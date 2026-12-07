declare module 'argon2-browser/dist/argon2-bundled.min.js' {
  export const ArgonType: {Argon2d: 0; Argon2i: 1; Argon2id: 2}

  type HashOptions = {
    pass: string
    salt: Uint8Array
    time: number
    mem: number
    parallelism: number
    hashLen: number
    type: 0 | 1 | 2
  }

  export function hash(
    options: HashOptions,
  ): Promise<{hash: Uint8Array<ArrayBuffer>; hashHex: string; encoded: string}>
}
declare module 'argon2-browser' {
  export * from 'argon2-browser/dist/argon2-bundled.min.js'
}
