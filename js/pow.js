/* ==========================================================================
   MS Estética Animal — prova de trabalho (anti-bot) para agendamentos
   SHA-256 síncrono em JS para resolver o desafio rápido sem travar a página.
   ========================================================================== */

(function (root) {
  'use strict';

  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
    0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
    0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
    0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
    0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
    0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
    0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2,
  ]);

  const textEncoder = new TextEncoder();
  const wordScratch = new Uint32Array(64);

  function rotr(value, bits) {
    return (value >>> bits) | (value << (32 - bits));
  }

  function sha256Words(message) {
    const length = message.length;
    const bitLengthHi = Math.floor(length / 0x20000000);
    const bitLengthLo = (length << 3) >>> 0;
    const paddedLength = (((length + 9 + 63) >> 6) << 6);
    const data = new Uint8Array(paddedLength);
    data.set(message);
    data[length] = 0x80;
    const view = new DataView(data.buffer);
    view.setUint32(paddedLength - 8, bitLengthHi);
    view.setUint32(paddedLength - 4, bitLengthLo);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;
    const w = wordScratch;

    for (let offset = 0; offset < paddedLength; offset += 64) {
      for (let i = 0; i < 16; i += 1) {
        w[i] = view.getUint32(offset + i * 4);
      }
      for (let i = 16; i < 64; i += 1) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }

      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      let f = h5;
      let g = h6;
      let h = h7;

      for (let i = 0; i < 64; i += 1) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
      h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0;
      h7 = (h7 + h) >>> 0;
    }

    return new Uint32Array([h0, h1, h2, h3, h4, h5, h6, h7]);
  }

  function sha256Hex(text) {
    const words = sha256Words(textEncoder.encode(text));
    let hex = '';
    for (let i = 0; i < words.length; i += 1) {
      hex += words[i].toString(16).padStart(8, '0');
    }
    return hex;
  }

  function matchesDifficulty(words, difficulty) {
    const fullBytes = Math.floor(difficulty / 2);
    for (let i = 0; i < fullBytes; i += 1) {
      const byte = (words[i >> 2] >>> (24 - (i & 3) * 8)) & 0xff;
      if (byte !== 0) return false;
    }
    if (difficulty % 2 === 1) {
      const byte = (words[fullBytes >> 2] >>> (24 - (fullBytes & 3) * 8)) & 0xff;
      if ((byte & 0xf0) !== 0) return false;
    }
    return true;
  }

  function encodeUtf8(text) {
    return textEncoder.encode(text);
  }

  async function solveChallenge(challenge, { onProgress, signal } = {}) {
    const id = String((challenge && challenge.id) || '');
    const difficulty = Number(challenge && challenge.difficulty);
    if (!id || !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 8) {
      throw new Error('Desafio de segurança inválido.');
    }
    const prefix = encodeUtf8(`${id}:`);
    const maxAttempts = 10000000;
    for (let answer = 0; answer < maxAttempts; answer += 1) {
      if (signal && signal.aborted) throw new Error('Verificação cancelada.');
      const suffix = encodeUtf8(String(answer));
      const message = new Uint8Array(prefix.length + suffix.length);
      message.set(prefix, 0);
      message.set(suffix, prefix.length);
      if (matchesDifficulty(sha256Words(message), difficulty)) {
        return { challengeId: id, challengeAnswer: String(answer) };
      }
      if (answer > 0 && answer % 4096 === 0) {
        if (typeof onProgress === 'function') onProgress(answer);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    throw new Error('Não foi possível concluir a verificação de segurança.');
  }

  async function requestChallenge() {
    let response;
    try {
      response = await fetch('/api/agenda/challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: '{}',
        credentials: 'same-origin',
      });
    } catch {
      throw new Error('Sem conexão com o servidor. Verifique sua internet e tente novamente.');
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok || !data || !data.ok || !data.challenge) {
      throw new Error((data && data.error) || 'Não foi possível iniciar a verificação de segurança.');
    }
    return data.challenge;
  }

  async function getProof(options) {
    const challenge = await requestChallenge();
    return solveChallenge(challenge, options);
  }

  const api = { sha256Hex, solveChallenge, requestChallenge, getProof };

  root.MSSecurity = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
