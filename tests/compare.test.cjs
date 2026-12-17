const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = source.indexOf('function compareText(');
const end = source.indexOf('\n/* 对比窗口', start);
const { compare, pair } = new Function(source.slice(start, end) + '\nreturn {compare:compareText, pair:pairCompareParts};')();

function check(a, b) {
  const result = compare(a, b);
  const without = type => result.parts.filter(p => p.type !== type).map(p => p.text).join('');
  assert.equal(without('add'), a);
  assert.equal(without('del'), b);
  const paired = pair(result.parts).flat();
  assert.equal(paired.map(p => p.original).join(''), a);
  assert.equal(paired.map(p => p.revised).join(''), b);
  return result;
}

test('双栏把一次改写配成一对，单侧变化在另一栏保留空位置', () => {
  const { parts } = check('旧段。\n时间为周一。\n末尾', '时间为周三。\n末尾新增');
  assert.deepEqual(pair(parts).flat().filter(p => p.changed), [
    {original:'旧段。\n', revised:'', changed:true},
    {original:'一', revised:'三', changed:true},
    {original:'', revised:'新增', changed:true}
  ]);
});

test('插入完整段落后两侧后文对齐，长篇相同内容不逐行生成节点', () => {
  const common = '开头\n'.repeat(5000);
  const result = check(common + '末尾', common + '第一行\n第二行\n末尾');
  const blocks = pair(result.parts);
  assert.ok(blocks.length <= 4);
  assert.deepEqual(blocks.at(-1), [{original:'末尾', revised:'末尾', changed:false}]);
});

test('多处修改中完整插入或删除的一行不占用上一行的标点', () => {
  const left = '周一复查。\n原句。\n结束。';
  const right = '周三复查。\n原句。\n新增随访内容。\n结束。';
  const line = '新增随访内容。\n';
  assert.equal(check(left, right).parts.find(p => p.text.includes('随访')).text, line);
  assert.equal(check(right, left).parts.find(p => p.text.includes('随访')).text, line);
  const appended = check('原有文字。周一复查。\n保留段落。', '周三复查。\n保留段落。新加一段。');
  assert.deepEqual(appended.parts.at(-1), {type:'add', text:'新加一段。'});
});

test('以文本 1 为原文，中文替换时先标删除，再标新增', () => {
  const { parts } = check('复查时间为周一。', '复查时间为周三。');
  assert.deepEqual(parts, [
    {type:'same', text:'复查时间为周'}, {type:'del', text:'一'},
    {type:'add', text:'三'}, {type:'same', text:'。'}
  ]);
});

test('空单元格、换行、空格、相同输入和非基本平面字符', () => {
  assert.deepEqual(check('', '').parts, []);
  const text = 'a\n 😀\t0<em>原样</em>';
  assert.deepEqual(check('', text).parts, [{type:'add', text}]);
  assert.deepEqual(check(text, '').parts, [{type:'del', text}]);
  assert.deepEqual(check(text, text).parts, [{type:'same', text}]);
  assert.equal(check('😀甲\n乙','😃甲乙').parts[0].text, '😀');
  assert.equal(check('甲乙', '甲\n乙').parts[1].text, '\n');
});

test('984 和 1128 字的两份大幅改写文本仍能逐处识别短标题', () => {
  for (const newline of ['\\n', '\n', '']) {
    const headings = Array.from({ length:24 }, (_, i) => `第${i + 1}节记录：${newline}`);
    const make = (ch, size) => headings.map(h => ch.repeat(30) + h).join('').padEnd(size - 1, ch) + '。';
    const a = make('甲', 984), b = make('乙', 1128);
    for (const [left, right] of [[a, b], [b, a]]) {
      const { parts, coarse } = check(left, right);
      assert.equal(coarse, false);
      assert.deepEqual(parts.filter(p => p.type === 'same').map(p => p.text), [...headings, '。']);
      assert.equal(pair(parts).flat().filter(p => p.changed).length, 25);
    }
  }
});

test('单行大幅改写保留中间相同的短句和非基本平面字符', () => {
  const middle = '统一安排😀周末见。';
  const { parts } = check('甲'.repeat(2000) + middle + '乙'.repeat(2000),
                          '丙'.repeat(2200) + middle + '丁'.repeat(1600));
  assert.equal(parts.filter(p => p.type === 'same').map(p => p.text).join(''), middle);
});

test('标点重复、换行混用时，新增和删除都能保留原句的句尾', () => {
  for (const end of ['。', '！', '？', '。\\n', '。\n']) {
    const a = '甲段' + end + '乙段。', b = '丙段' + end + '新增' + end + '乙段。';
    for (const [left, right] of [[a, b], [b, a]]) {
      const result = check(left, right);
      assert.equal(result.parts.find(p => p.text.includes('新增')).text, '新增' + end);
    }
  }
});

test('随机短文本与小规模动态规划计算的最少增删字符数一致', () => {
  let seed = 17;
  function random(n) { seed = (1664525 * seed + 1013904223) >>> 0; return seed % n; }
  const alphabet = '甲乙丙丁戊\n 。！？\\n';
  const text = () => Array.from({ length: random(23) }, () => alphabet[random(alphabet.length)]).join('');
  for (let t = 0; t < 1200; t++) {
    const a = text(), b = text();
    const { parts, coarse } = check(a, b);
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 0; i < a.length; i++) {
      const row = [i + 1];
      for (let j = 0; j < b.length; j++) row.push(a[i] === b[j] ? prev[j] : Math.min(row[j], prev[j + 1]) + 1);
      prev = row;
    }
    assert.equal(coarse, false);
    assert.equal(parts.reduce((n, p) => n + (p.type === 'same' ? 0 : p.text.length), 0), prev[b.length]);
  }
});

test('长文本仅标注变化处，大幅改写仍可还原两份原文', () => {
  const block = '模拟长文本的共同段落。\n'.repeat(8000);
  const result = check('甲' + block + '乙' + block, '丙' + block + '丁' + block);
  assert.equal(result.coarse, false);
  assert.equal(result.parts.filter(p => p.type === 'add').map(p => p.text).join(''), '丙丁');
  assert.equal(check('甲'.repeat(15000), '乙'.repeat(15000)).coarse, true);
  check('甲'.repeat(3000) + block + '乙', '😀'.repeat(1400) + block + '丙');
});
