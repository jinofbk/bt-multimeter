// 실행: node test-parser.js   (해석기 예제값 검사)
const D = require('./dmm-parser.js');
const h = s => s.trim().split(/\s+/).map(x => parseInt(x, 16));
let fail = 0;
function check(name, got, want) {
  const ok = Object.keys(want).every(k => JSON.stringify(got[k]) === JSON.stringify(want[k]));
  console.log((ok ? 'OK   ' : 'FAIL ') + name + '  →  ' + got.meter + ' | ' + got.mode + ' | ' + got.display + ' ' + (got.unit || '') + ' | ' + (got.flags || []).join(','));
  if (!ok) { fail++; console.log('      기대값:', JSON.stringify(want), '\n      결과:', JSON.stringify(got)); }
}
// OWON (출처: go-blemultimeter README·테스트, dmm-tools 테스트)
check('OW18E AC 126.91V', D.decodeAuto([98,240,4,0,147,49]), { meter:'OWON OW18E', value:126.91, unit:'V', display:'126.91', flags:['AC','AUTO'] });
check('OW18E DC -12.34V', D.decodeAuto([0x22,0xF0,0x04,0x00,0xD2,0x84]), { value:-12.34, unit:'V', display:'-12.34' });
check('OW18E 2.390kΩ', D.decodeAuto([0x2B,0xF1,0x04,0x00,0x56,0x09]), { value:2.39, unit:'kΩ', display:'2.390', mode:'저항' });
check('OW18E DC 0.0031V HOLD', D.decodeAuto([0x24,0xF0,0x05,0x00,0x1F,0x00]), { value:0.0031, unit:'V', flags:['DC','AUTO','HOLD'] });
check('OWON 249.3mV', D.decodeAuto([0x19,0xF0,0x04,0x00,0xBD,0x09]), { value:249.3, unit:'mV' });
check('OWON 29°C', D.decodeAuto([0x20,0xF2,0x00,0x00,0x1D,0x00]), { value:29, unit:'°C' });
check('OWON 통전 OL', D.decodeAuto([0xE7,0xF2,0x00,0x00,0x00,0x00]), { display:'OL', mode:'통전(부저)' });
check('OWON 다이오드 OL', D.decodeAuto([0xA7,0xF2,0x00,0x00,0x00,0x00]), { display:'OL', mode:'다이오드', unit:'V' });
check('OWON -234.7mV', D.decodeAuto([0x19,0xF0,0x04,0x00,0x2B,0x89]), { value:-234.7, unit:'mV' });
// ZOTEK (출처: dmm-tools 역분석 문서 §9, Bluetooth-DMM 위키)
check('ZT-300AB -12.34V DC', D.decodeAuto(h('1B 84 70 41 08 5C 7D 7F 66 FA 3A')), { meter:'ZOYI ZT-300AB', value:-12.34, unit:'V', mode:'DC 전압', flags:['DC','AUTO','블루투스'] });
check('ZT-300AB 22°C', D.decodeAuto(h('1b 84 70 b1 49 6a 9f 3c 66 aa 3b')), { meter:'ZOYI ZT-300AB', value:22, unit:'°C' });
// 특수 표시: 3~7번 바이트만 바꿔서 시험 (평문으로 만든 뒤 다시 암호화)
const KEY=[0x41,0x21,0x73,0x55,0xA2,0xC1,0x32,0x71,0x66,0xAA,0x3B];
const enc = plain => plain.map((x,i)=>x^KEY[i]);
const mk = b37 => enc([0x5A,0xA5,0x03, ...b37, 0x00,0x00,0x00]);
check('ZT-300AB AUTO 대기', D.decodeAuto(mk([0xE0,0x2E,0x63,0x25,0x07])), { display:'AUTO(대기)' });
check('ZT-300AB EF', D.decodeAuto(mk([0x04,0xE0,0xE5,0x04,0x00])), { display:'EF (NCV)' });
check('ZT-300AB OL', D.decodeAuto(mk([0x00,0xE0,0x6B,0x01,0x00])), { display:'OL' });
check('ZT-300AB ----', D.decodeAuto(mk([0x00,0x04,0x04,0x04,0x04])), { display:'----' });
// 실기기 ZT-300AB 에서 받은 값 (2026-12-16, 계기 화면과 대조함)
check('실기기 대기 AUTO', D.decodeAuto(h('1B 84 70 B1 8C A2 17 76 66 AA 3B')), { display:'AUTO(대기)' });
check('실기기 리드 맞댐 0.000kΩ 삑', D.decodeAuto(h('1B 84 70 B9 59 2A D9 7A 66 AC 3A')), { display:'0.000', unit:'kΩ', mode:'통전(부저)' });
check('실기기 HOLD 120.3kΩ', D.decodeAuto(h('1B 84 70 51 08 2C A9 6E 66 AC 3B')), { value:120.3, unit:'kΩ', flags:['HOLD','블루투스'] });
check('실기기 건전지 1.290V DC', D.decodeAuto(h('1B 84 70 51 18 0C DD 7A 66 FA 3A')), { value:1.29, display:'1.290', unit:'V', mode:'DC 전압', flags:['DC','AUTO','블루투스'] });
check('실기기 건전지 거꾸로 -1.291V', D.decodeAuto(h('1B 84 70 41 18 0C 3D 7B 66 FA 3A')), { value:-1.291, display:'-1.291', unit:'V', mode:'DC 전압' });
check('실기기 묶음(꼬리 2바이트 + 값)', D.decodeAuto(h('47 21 29 F0 A1 C5 98 9C FD B5 3B D6 E2')), { meter:'ZOYI ZT-300AB', value:120.3, unit:'kΩ', flags:['HOLD','블루투스'] });
check('실기기 묶음(값 + 다음 값 앞 9바이트)', D.decodeAuto(h('1B 84 70 51 08 2C A9 6E 66 AC 3B 8A 47 AB 37 BE CD 81 B5 BB')), { value:120.3, unit:'kΩ' });
// 실기기 OW18E 에서 받은 값 (2026-12-16)
check('실기기 OWON 대기 0.0000V DC AUTO', D.decodeAuto(h('24 F0 04 00 00 00')), { meter:'OWON OW18E', display:'0.0000', unit:'V', mode:'DC 전압', flags:['DC','AUTO'] });
check('실기기 OWON 묶음(꼬리 2바이트 + 값)', D.decodeAuto(h('82 80 24 F0 04 00 4C 80')), { display:'-0.0076', unit:'V', mode:'DC 전압', flags:['DC','AUTO'] });
check('실기기 OWON 묶음(꼬리 4 + 값 2개 + 머리 4)', D.decodeAuto(h('04 00 02 00 24 F0 04 00 00 00 24 F0 04 00 46 80 24 F0 04 00')), { display:'-0.0070', unit:'V', flags:['DC','AUTO'] });
check('실기기 OWON 건전지 1.2876V', D.decodeAuto(h('24 F0 04 00 4C 32')), { value:1.2876, display:'1.2876', unit:'V', mode:'DC 전압' });
check('실기기 OWON 건전지 거꾸로 -1.2870V', D.decodeAuto(h('24 F0 04 00 46 B2')), { value:-1.287, display:'-1.2870', unit:'V' });
check('실기기 OWON HOLD 1.2405V', D.decodeAuto(h('24 F0 05 00 75 30')), { display:'1.2405', unit:'V', flags:['DC','AUTO','HOLD'] });
check('실기기 OWON 통전 맞댐 0.72Ω', D.decodeAuto(h('E2 F2 00 00 48 00')), { display:'0.72', unit:'Ω', mode:'통전(부저)' });
check('실기기 OWON 저항 OL MΩ', D.decodeAuto(h('37 F1 04 00 FF 7F')), { display:'OL', unit:'MΩ', mode:'저항' });
console.log(fail ? `\n실패 ${fail}건` : '\n전부 통과');
process.exit(fail ? 1 : 0);
