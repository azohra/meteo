/** CPython's random.Random: MT19937 seeded with init_by_array. */
export declare class PythonRandom {
  constructor(key: Uint32Array);
  random(): number;
  getrandbits(k: number): number;
  shuffle(items: unknown[]): void;
  uniform(a: number, b: number): number;
  gauss(mu: number, sigma: number): number;
}

export declare function randomFromMaterial(material: string): PythonRandom;
