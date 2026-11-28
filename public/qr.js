/**
 * Minimalist Offline SVG QR Code Generator (ISO/IEC 18004 Byte Mode, ECC Level L, Versions 1-10)
 * 100% self-contained & offline for local TrueNAS LAN phone pairing.
 */
'use strict';

window.SimpleQR = (() => {
  // Capacity (bytes) for ECC Level L, versions 1..10
  const VERSION_CAPACITIES = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271];
  // Total data codewords for ECC Level L, versions 1..10
  const DATA_CODEWORDS = [0, 19, 34, 55, 80, 108, 136, 156, 194, 232, 274];
  // EC codewords per block and block structure for ECC Level L, versions 1..10
  // [ecPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2]
  const BLOCK_INFO = [
    null,
    [7, 1, 19, 0, 0],
    [10, 1, 34, 0, 0],
    [15, 1, 55, 0, 0],
    [20, 1, 80, 0, 0],
    [26, 1, 108, 0, 0],
    [18, 2, 68, 0, 0],
    [20, 2, 78, 0, 0],
    [24, 2, 97, 0, 0],
    [30, 2, 116, 0, 0],
    [18, 2, 68, 2, 69]
  ];

  const ALIGNMENT_POS = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50]
  ];

  // GF(256) exp & log tables
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const root = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) {
        rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
      }
      rem[ecLen - 1] = gfMul(gen[ecLen], factor);
    }
    return rem;
  }

  function encodeData(text) {
    const bytes = new TextEncoder().encode(text);
    let ver = 1;
    while (ver <= 10 && bytes.length > VERSION_CAPACITIES[ver]) ver++;
    if (ver > 10) throw new Error('QR payload too long');

    const totalDataLen = DATA_CODEWORDS[ver];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode indicator (0100)
    pushBits(0b0100, 4);
    // Character count indicator (8 bits for v1-9, 16 bits for v10)
    pushBits(bytes.length, ver < 10 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    // Terminator up to 4 bits
    const maxBits = totalDataLen * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      codewords.push(b);
    }

    let padToggle = true;
    while (codewords.length < totalDataLen) {
      codewords.push(padToggle ? 0xEC : 0x11);
      padToggle = !padToggle;
    }

    // Split into blocks and compute RS error correction
    const [ecLen, g1Blocks, g1Len, g2Blocks, g2Len] = BLOCK_INFO[ver];
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (let i = 0; i < g1Blocks; i++) {
      const blk = codewords.slice(offset, offset + g1Len);
      offset += g1Len;
      dataBlocks.push(blk);
      ecBlocks.push(Array.from(rsEncode(blk, ecLen)));
    }
    for (let i = 0; i < g2Blocks; i++) {
      const blk = codewords.slice(offset, offset + g2Len);
      offset += g2Len;
      dataBlocks.push(blk);
      ecBlocks.push(Array.from(rsEncode(blk, ecLen)));
    }

    const interleaved = [];
    const maxDataLen = Math.max(g1Len, g2Len);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) {
        if (i < blk.length) interleaved.push(blk[i]);
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (const blk of ecBlocks) {
        interleaved.push(blk[i]);
      }
    }

    return { ver, codewords: interleaved };
  }

  function buildMatrix(ver, codewords) {
    const size = ver * 4 + 17;
    const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0=light, 1=dark
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    const setMod = (r, c, dark, res = true) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      grid[r][c] = dark ? 1 : 0;
      if (res) reserved[r][c] = 1;
    };

    // Finder patterns + separators
    const placeFinder = (row, col) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const inOuter = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6));
          const inInner = (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          setMod(row + r, col + c, inOuter || inInner, true);
        }
      }
    };
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Alignment patterns
    const pos = ALIGNMENT_POS[ver];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
        const ar = pos[i], ac = pos[j];
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
            setMod(ar + r, ac + c, dark, true);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) setMod(6, i, i % 2 === 0, true);
      if (!reserved[i][6]) setMod(i, 6, i % 2 === 0, true);
    }

    // Dark module & reserve format info areas
    setMod(size - 8, 8, true, true);
    for (let i = 0; i < 9; i++) {
      if (!reserved[8][i]) reserved[8][i] = 1;
      if (!reserved[i][8]) reserved[i][8] = 1;
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1;
      reserved[size - 1 - i][8] = 1;
    }

    // Place data bits (zigzag from bottom-right)
    const bitStream = [];
    for (const cw of codewords) {
      for (let b = 7; b >= 0; b--) bitStream.push((cw >>> b) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? (size - 1 - vert) : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!reserved[r][c]) {
            const dark = bitIdx < bitStream.length ? (bitStream[bitIdx++] === 1) : false;
            // Apply mask 0: (r + c) % 2 === 0
            grid[r][c] = ((r + c) % 2 === 0) ? (dark ? 0 : 1) : (dark ? 1 : 0);
          }
        }
      }
      upward = !upward;
    }

    // Format information for ECC Level L (01) and Mask 0 (000) -> precomputed BCH bits: 0x77c4
    const formatBits = 0x77c4;
    const fBit = (i) => ((formatBits >>> i) & 1) === 1;

    for (let i = 0; i <= 5; i++) setMod(8, i, fBit(i), true);
    setMod(8, 7, fBit(6), true);
    setMod(8, 8, fBit(7), true);
    setMod(7, 8, fBit(8), true);
    for (let i = 9; i < 15; i++) setMod(14 - i, 8, fBit(i), true);

    for (let i = 0; i < 8; i++) setMod(8, size - 1 - i, fBit(i), true);
    for (let i = 8; i < 15; i++) setMod(size - 15 + i, 8, fBit(i), true);

    return { size, grid };
  }

  function toSVG(text, margin = 3) {
    const { ver, codewords } = encodeData(text);
    const { size, grid } = buildMatrix(ver, codewords);
    const total = size + margin * 2;
    let paths = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c]) {
          paths += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" class="qr-svg"><rect width="${total}" height="${total}" fill="#ffffff" rx="2"/><path d="${paths}" fill="#121316"/></svg>`;
  }

  return { toSVG };
})();
