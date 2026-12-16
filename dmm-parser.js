/* 블루투스 멀티미터 데이터 해석기
 * 지원: OWON OW18E (6바이트 프레임), ZOYI ZT-300AB (ZOTEK 형식, XOR 암호화)
 * 출처: dmm-tools(antoinecellerier) 문서·코드에 정리된 역분석 자료. 실기기 검증 전.
 * 브라우저와 node 양쪽에서 씀.
 */
(function (root) {
  'use strict';

  function hex(bytes) {
    return Array.from(bytes, function (b) { return b.toString(16).toUpperCase().padStart(2, '0'); }).join(' ');
  }

  /* ---------------- OWON OW18E ---------------- */
  var OWON_PREFIX = ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G'];
  var OWON_FUNC = [
    { name: 'DC 전압', unit: 'V', ac: false, dc: true },
    { name: 'AC 전압', unit: 'V', ac: true },
    { name: 'DC 전류', unit: 'A', dc: true },
    { name: 'AC 전류', unit: 'A', ac: true },
    { name: '저항', unit: 'Ω' },
    { name: '정전용량', unit: 'F' },
    { name: '주파수', unit: 'Hz' },
    { name: '듀티비', unit: '%' },
    { name: '온도', unit: '°C' },
    { name: '온도', unit: '°F' },
    { name: '다이오드', unit: 'V' },
    { name: '통전(부저)', unit: 'Ω' },
    { name: 'hFE', unit: '' },
    { name: 'NCV(비접촉 검전)', unit: '' }
  ];

  function decodeOwon(b) {
    if (!b || b.length < 6) return null;
    var gear = b[0] | (b[1] << 8);
    var dp = gear & 7;
    var prefixIdx = (gear >> 3) & 7;
    var code = (gear >> 6) & 0xF;
    var status = b[2] | (b[3] << 8);
    var raw = b[4] | (b[5] << 8);
    var neg = (raw & 0x8000) !== 0;
    var mag = raw & 0x7FFF;
    var f = OWON_FUNC[code] || { name: '알 수 없음(' + code + ')', unit: '' };
    var prefix = OWON_PREFIX[prefixIdx];
    var flags = [];
    if (f.ac) flags.push('AC');
    if (f.dc) flags.push('DC');
    if (status & 0x04) flags.push('AUTO');
    if (status & 0x01) flags.push('HOLD');
    if (status & 0x02) flags.push('REL');
    if (status & 0x10) flags.push('MIN');
    if (status & 0x20) flags.push('MAX');
    if (status & 0x08) flags.push('배터리부족');

    var value = null, display;
    if (dp === 7) display = 'OL';
    else if (dp === 6) display = 'UL';
    else if (mag === 0x6FFF) display = '----';
    else if (code === 13 && dp === 0 && mag <= 4) { value = mag; display = '레벨 ' + mag; }
    else {
      value = (neg ? -1 : 1) * mag / Math.pow(10, dp);
      display = (neg ? '-' : '') + (mag / Math.pow(10, dp)).toFixed(dp);
    }
    return {
      meter: 'OWON OW18E',
      mode: f.name,
      value: value,
      display: display,
      unit: f.unit ? prefix + f.unit : '',
      flags: flags,
      markerOk: (b[1] & 0xFC) === 0xF0,
      raw: hex(b.slice(0, 6))
    };
  }

  /* ---------------- ZOYI ZT-300AB (ZOTEK) ---------------- */
  var ZOTEK_KEY = [0x41, 0x21, 0x73, 0x55, 0xA2, 0xC1, 0x32, 0x71, 0x66, 0xAA,
                   0x3B, 0xD0, 0xE2, 0xA8, 0x33, 0x14, 0x20, 0x1A, 0xAA, 0xBB];
  var GLYPH = { 0xEB: '0', 0x0A: '1', 0xAD: '2', 0x8F: '3', 0x4E: '4', 0xC7: '5',
                0xE7: '6', 0x8A: '7', 0xEF: '8', 0xCF: '9', 0xEE: 'A', 0xE5: 'E',
                0xE4: 'F', 0x61: 'L', 0x27: 'o', 0x23: 'u', 0x65: 't', 0x04: '-',
                0x00: ' ', 0x67: 'b', 0xE1: 'C', 0x2F: 'd' };
  var ZOTEK_TYPE_NAME = { 1: 'ZT-5BQ', 2: 'ZT-5B', 3: 'ZT-300AB', 4: 'ZT-5566' };
  var ZOTEK_LEN = { 1: 10, 2: 10, 3: 11, 4: 19 };

  function descrambleZotek(b) {
    var out = new Array(b.length);
    for (var i = 0; i < b.length; i++) out[i] = b[i] ^ ZOTEK_KEY[i % 20];
    return out;
  }

  function isZotek(b) {
    if (!b || b.length < 3) return false;
    return ((b[0] ^ ZOTEK_KEY[0]) === 0x5A) && ((b[1] ^ ZOTEK_KEY[1]) === 0xA5);
  }

  function bit(v, n) { return (v >> n) & 1; }

  function decodeZotek(b) {
    if (!isZotek(b)) return null;
    return decodeZotekPlain(descrambleZotek(b), b);
  }

  /* 계기가 값을 몰아서 보내면 블루투스 묶음(최대 20바이트) 하나에 "앞 값의 꼬리 + 다음 값"이 같이 옴.
   * 열쇠는 묶음 안 위치 기준이라 묶음째 풀고, 그 안에서 5A A5 로 시작하는 온전한 값을 찾음.
   * (실기기 ZT-300AB 에서 확인: 20바이트 + 13바이트로 나뉘어 옴)
   * ponytail: 두 묶음에 걸쳐 잘린 값은 버림. 같은 값이 초당 3번 오므로 문제없음. 한 값도 놓치면 안 되면 묶음을 이어 붙이는 버퍼 필요 */
  function findZotekFrame(b) {
    var p = descrambleZotek(b);
    for (var i = p.length - 3; i >= 0; i--) {
      var len = ZOTEK_LEN[p[i + 2]];
      if (p[i] === 0x5A && p[i + 1] === 0xA5 && len && i + len <= p.length) return p.slice(i, i + len);
    }
    return null;
  }

  function decodeZotekPlain(p, b) {
    var type = p[2];
    var res = { meter: 'ZOYI ' + (ZOTEK_TYPE_NAME[type] || ('type ' + type)), type: type,
                plain: hex(p), raw: hex(b) };
    if (!ZOTEK_LEN[type] || p.length < ZOTEK_LEN[type]) {
      res.error = '패킷 길이 부족 또는 모르는 형식';
      return res;
    }
    if (type === 4) { res.error = 'ZT-5566 형식은 아직 해석 안 함'; return res; }

    // 숫자 4자리 (형식 1~3 공통)
    var g = [
      (p[3] & 0xF0) | (p[4] & 0x0F),
      (p[4] & 0xF0) | (p[5] & 0x0F),
      (p[5] & 0xF0) | (p[6] & 0x0F),
      (p[6] & 0xF0) | (p[7] & 0x0F)
    ];
    var chars = g.map(function (x) { var c = GLYPH[x & 0xEF]; return c === undefined ? '?' : c; });
    var neg = bit(p[3], 4) === 1;
    // 소수점 위치: 해당 자리 앞에 점
    var dpBefore = 0;
    if (bit(p[6], 4)) dpBefore = 3;
    if (bit(p[5], 4)) dpBefore = 2;
    if (bit(p[4], 4)) dpBefore = 1; // 여러 개면 왼쪽 우선(V1 방식)

    var text = chars.join('');
    var value = null, display;
    if (chars[2] === 'L' || text.indexOf('L') >= 0) display = 'OL';
    else if (chars[0] === 'A' && text.indexOf('u') >= 0) display = 'AUTO(대기)';
    else if (text.indexOf('E') >= 0 && text.indexOf('F') >= 0) display = 'EF (NCV)';
    else if (/^[ \-]+$/.test(text) && text.indexOf('-') >= 0) display = text.trim();
    else if (/^[0-9 ]+$/.test(text)) {
      var digits = chars.map(function (c) { return c === ' ' ? '0' : c; }).join('');
      var s = dpBefore ? digits.slice(0, dpBefore) + '.' + digits.slice(dpBefore) : digits;
      value = (neg ? -1 : 1) * parseFloat(s);
      // 앞쪽 0 정리 (소수점 앞 한 자리는 남김)
      var shown = s.replace(/^0+(?=\d)/, '');
      display = (neg ? '-' : '') + shown;
    } else display = text;

    var flags = [], unit = '', mode = '';
    if (type === 3) {
      var b3 = p[3], b7 = p[7], b8 = p[8], b9 = p[9], b10 = p[10];
      if (bit(b8, 3)) flags.push('AC');
      if (bit(b9, 6)) flags.push('DC');
      if (bit(b10, 0)) flags.push('AUTO');
      if (bit(b10, 1)) flags.push('MANUAL');
      if (bit(b7, 4)) flags.push('HOLD');
      if (bit(b3, 1)) flags.push('REL(Δ)');
      if (bit(b8, 1)) flags.push('MIN');
      if (bit(b8, 0)) flags.push('MAX');
      if (bit(b3, 0)) flags.push('배터리부족');
      if (bit(b3, 2)) flags.push('블루투스');

      var pre = '';
      if (bit(b9, 4)) { unit = 'V'; if (bit(b9, 5)) pre = 'm'; mode = '전압'; }
      else if (bit(b9, 7)) { unit = 'A'; if (bit(b10, 3)) pre = 'm'; else if (bit(b10, 2)) pre = 'µ'; mode = '전류'; }
      else if (bit(b9, 1)) { unit = 'Ω'; if (bit(b9, 3)) pre = 'M'; else if (bit(b9, 2)) pre = 'k'; mode = '저항'; }
      else if (bit(b9, 0)) { unit = 'Hz'; if (bit(b9, 3)) pre = 'M'; else if (bit(b9, 2)) pre = 'k'; mode = '주파수'; }
      else if (bit(b8, 4)) { unit = 'F'; if (bit(b8, 7)) pre = 'n'; else if (bit(b8, 5)) pre = 'µ'; else if (bit(b8, 6)) pre = 'm'; mode = '정전용량'; }
      else if (bit(b8, 2)) { unit = '%'; mode = '듀티비'; }
      else if (bit(b7, 6)) { unit = '°C'; mode = '온도'; }
      else if (bit(b7, 5)) { unit = '°F'; mode = '온도'; }
      unit = pre + unit;
      if (bit(b7, 7)) mode = '다이오드';
      if (bit(b3, 3)) mode = '통전(부저)';
      if (mode === '전압' || mode === '전류') mode = (flags.indexOf('AC') >= 0 ? 'AC ' : flags.indexOf('DC') >= 0 ? 'DC ' : '') + mode;
      if (!mode && display.indexOf('EF') === 0) mode = 'NCV(비접촉 검전)';
    } else {
      res.note = '이 형식의 표시 기호(단위·AC/DC)는 해석 안 함. 숫자만 표시';
    }
    res.mode = mode || '-';
    res.value = value;
    res.display = display;
    res.unit = unit;
    res.flags = flags;
    res.digits = text;
    return res;
  }

  /* ---------------- 자동 판별 ---------------- */
  function decodeAuto(bytes) {
    var b = Array.from(bytes);
    if (isZotek(b)) return decodeZotek(b);
    var f = findZotekFrame(b);
    if (f) return decodeZotekPlain(f, b);
    if (b.length >= 6) {
      // OWON 도 몰아 보낼 때 묶음에 "앞 값 꼬리 + 값들"이 섞여 옴(실기기 확인: 20바이트·8바이트 묶음).
      // 표식(둘째 바이트 F0~F3, 넷째 바이트 00)이 맞는 마지막 온전한 6바이트를 읽음. 못 찾으면 앞 6바이트 그대로
      for (var i = b.length - 6; i >= 0; i--) {
        if ((b[i + 1] & 0xFC) === 0xF0 && b[i + 3] === 0x00) return decodeOwon(b.slice(i, i + 6));
      }
      return decodeOwon(b);
    }
    return { meter: '알 수 없음', error: '바이트 수 부족(' + b.length + ')', raw: hex(b) };
  }

  var api = { decodeAuto: decodeAuto, decodeOwon: decodeOwon, decodeZotek: decodeZotek,
              descrambleZotek: descrambleZotek, isZotek: isZotek, hex: hex };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DMM = api;
})(this);
