import type { J2kWorkerRequest, J2kWorkerRequestBody, J2kWorkerResponse } from "./j2k-worker.js";

export type J2kJobResponse = Extract<
  J2kWorkerResponse,
  { type: "decoded" } | { type: "sampled" } | { type: "done" }
>;

export interface PoolWorkerLike {
  postMessage(message: J2kWorkerRequest, transferList?: readonly ArrayBuffer[]): void;
  on(event: "message", listener: (response: J2kWorkerResponse) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  terminate(): Promise<number>;
}

interface PendingJob {
  body: J2kWorkerRequestBody;
  transfer: ArrayBuffer[];
  resolve: (response: J2kJobResponse) => void;
  reject: (error: Error) => void;
}

interface PoolWorker {
  worker: PoolWorkerLike;
  inFlight: PendingJob | undefined;
}

export interface J2kPoolCore {
  readonly size: number;
  readonly liveWorkers: () => number;
  runJob(body: J2kWorkerRequestBody, transfer?: ArrayBuffer[]): Promise<J2kJobResponse>;
  close(): Promise<void>;
}

/**
 * Worker lifecycle, O(1) FIFO job queue, and failure isolation for the J2K
 * pool. Separated from worker_threads spawning so failure modes can be tested
 * deterministically without leaking test hooks into the public pool options.
 */
export async function createJ2kPoolCore(
  size: number,
  spawnWorker: () => PoolWorkerLike,
): Promise<J2kPoolCore> {
  const workers: PoolWorker[] = [];
  const idle: PoolWorker[] = [];
  const queue: Array<PendingJob | undefined> = [];
  let queueHead = 0;
  let closed = false;
  let deadError: Error | undefined;
  let nextId = 1;

  const enqueue = (job: PendingJob): void => {
    queue.push(job);
  };

  const dequeue = (): PendingJob | undefined => {
    if (queueHead >= queue.length) return undefined;
    const job = queue[queueHead]!;
    queue[queueHead] = undefined;
    queueHead += 1;
    if (queueHead === queue.length) {
      queue.length = 0;
      queueHead = 0;
    } else if (queueHead >= 64 && queueHead * 2 >= queue.length) {
      queue.splice(0, queueHead);
      queueHead = 0;
    }
    return job;
  };

  const drainQueue = (error: Error): void => {
    for (let i = queueHead; i < queue.length; i++) {
      queue[i]?.reject(error);
    }
    queue.length = 0;
    queueHead = 0;
  };

  const dispatch = (handle: PoolWorker, firstJob: PendingJob): void => {
    let job: PendingJob | undefined = firstJob;
    while (job !== undefined) {
      if (closed || workers.indexOf(handle) === -1) {
        job.reject(deadError ?? new Error("J2K decoder pool is closed"));
        return;
      }
      handle.inFlight = job;
      const request: J2kWorkerRequest = { ...job.body, id: nextId++ };
      try {
        handle.worker.postMessage(request, job.transfer);
        return;
      } catch (error) {
        handle.inFlight = undefined;
        job.reject(error instanceof Error ? error : new Error(String(error)));
        if (closed || workers.indexOf(handle) === -1) return;
        job = dequeue();
        if (job === undefined) {
          idle.push(handle);
          return;
        }
      }
    }
  };

  const settleWorker = (handle: PoolWorker): void => {
    if (closed || workers.indexOf(handle) === -1) return;
    const next = dequeue();
    if (next !== undefined) {
      dispatch(handle, next);
    } else {
      idle.push(handle);
    }
  };

  const failWorker = (handle: PoolWorker, error: Error): void => {
    const at = workers.indexOf(handle);
    if (at === -1) return;
    workers.splice(at, 1);
    const idleAt = idle.indexOf(handle);
    if (idleAt !== -1) idle.splice(idleAt, 1);
    const job = handle.inFlight;
    handle.inFlight = undefined;
    void handle.worker.terminate();
    if (job !== undefined) job.reject(error);
    if (workers.length === 0) {
      deadError = error;
      closed = true;
      drainQueue(error);
    }
  };

  const spawn = (): Promise<PoolWorker> =>
    new Promise((resolve, reject) => {
      const worker = spawnWorker();
      const handle: PoolWorker = { worker, inFlight: undefined };
      let booted = false;
      let settled = false;
      const failBoot = (error: Error): void => {
        if (settled) return;
        settled = true;
        void worker.terminate();
        reject(error);
      };
      worker.on("message", (response: J2kWorkerResponse) => {
        if (response.type === "ready") {
          if (settled) return;
          settled = true;
          booted = true;
          resolve(handle);
          return;
        }
        if (response.type === "boot-error") {
          failBoot(new Error(`J2K pool worker failed to boot: ${response.error}`));
          return;
        }
        const job = handle.inFlight;
        handle.inFlight = undefined;
        if (job === undefined) return;
        if (
          response.type === "decoded" ||
          response.type === "sampled" ||
          response.type === "done"
        ) {
          job.resolve(response);
        } else {
          job.reject(new Error(response.error));
        }
        settleWorker(handle);
      });
      worker.on("error", (error) => {
        if (!booted) {
          failBoot(error);
        } else {
          failWorker(handle, error);
        }
      });
      worker.on("exit", (code) => {
        if (!settled) {
          settled = true;
          reject(new Error(`J2K pool worker exited with code ${code} before becoming ready`));
        } else if (booted && !closed) {
          failWorker(handle, new Error(`J2K pool worker exited with code ${code}`));
        }
      });
    });

  const spawned = await Promise.allSettled(Array.from({ length: size }, spawn));
  const failures = spawned.filter((s) => s.status === "rejected");
  if (failures.length > 0) {
    for (const s of spawned) {
      if (s.status === "fulfilled") void s.value.worker.terminate();
    }
    throw (failures[0] as PromiseRejectedResult).reason;
  }
  for (const s of spawned) {
    const handle = (s as PromiseFulfilledResult<PoolWorker>).value;
    workers.push(handle);
    idle.push(handle);
  }

  const submit = (job: PendingJob): void => {
    const handle = idle.pop();
    if (handle !== undefined) {
      dispatch(handle, job);
    } else {
      enqueue(job);
    }
  };

  const runJob = (
    body: J2kWorkerRequestBody,
    transfer: ArrayBuffer[] = [],
  ): Promise<J2kJobResponse> =>
    new Promise((resolve, reject) => {
      if (closed) {
        reject(deadError ?? new Error("J2K decoder pool is closed"));
        return;
      }
      submit({ body, transfer, resolve, reject });
    });

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    const closing = new Error("J2K decoder pool closed");
    drainQueue(closing);
    for (const handle of workers) {
      const job = handle.inFlight;
      handle.inFlight = undefined;
      if (job !== undefined) job.reject(closing);
    }
    await Promise.all(workers.map((handle) => handle.worker.terminate()));
    workers.length = 0;
    idle.length = 0;
  };

  return { size, liveWorkers: () => workers.length, runJob, close };
}
