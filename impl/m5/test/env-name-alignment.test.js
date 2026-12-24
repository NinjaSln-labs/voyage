// CommandCode key 名对齐（t000053）：jinteng 10-29 起规范名为 VOYAGE_COMMANDCODE，旧名已判废。
// 脚本若再读旧名，下次轮换会静默沿用旧 key 到 401（只丢流量、不报错）。
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('CommandCode 已摘除：活动脚本不得再引用其端点或环境变量', () => {
  const dir = path.join(__dirname, '../scripts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  const offenders = files.filter((f) => sources[f].includes('process.env.VOYAGO_COMANDCODE'));
  assert.deepStrictEqual(offenders, [], '旧名 VOYAGO_COMANDCODE 已作废，六处调用点须改读 VOYAGE_COMMANDCODE');
  // 2026-11-22：订阅 2026-11-20 到期（t000054），credits 耗尽 ⇒ 两个免费模型一律 400
  // 「insufficient credits」，团队集 11-21 产出归零 ⇒ 全部活动调用点摘除（同 APInex 处置）。
  // 2026-11-22：用户裁定**不续费** ⇒ 彻底清理（服务端 voyage.env 的注入行同步删除）；
  // jinteng 里若仍存同名凭据，那是别的仓在管，不在本仓引用面。
  const consumers = files.filter((f) => sources[f].includes('api.commandcode.ai')
    || sources[f].includes('process.env.VOYAGE_COMMANDCODE'));
  assert.deepStrictEqual(consumers, [], 'CommandCode 已摘除，活动脚本不得再引用其端点或环境变量');
});

test('OpenDesign 调用点只读 jinteng 规范名 VOYAGE_OPENDESIGN', () => {
  // 2026-12-04：OpenDesign key 已轮换且规范名由 NKP_OPENDESIGN 改为 VOYAGE_OPENDESIGN；
  // 旧名已从 jinteng 删除，脚本再读旧名会因缺 Key 静默跳过（只丢流量、不报错）。
  const dir = path.join(__dirname, '../scripts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  const codeOf = (f) => sources[f]
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  const legacy = files.filter((f) => codeOf(f).includes('process.env.NKP_OPENDESIGN'));
  assert.deepStrictEqual(legacy, [], '旧名 NKP_OPENDESIGN 已作废，须改读 VOYAGE_OPENDESIGN');
  const consumers = files.filter((f) => f !== 'opendesign-models.js'
    && (sources[f].includes('OPENDESIGN_BASE_URL') || sources[f].includes('OPENDESIGN_MODELS')
      || sources[f].includes('OPENDESIGN_PRIMARY')));
  assert.ok(consumers.length >= 6, '入口/团队集/红队/评测/回放链均应接入 opendesign');
  const nonCanonical = consumers.filter((f) => !sources[f].includes('process.env.VOYAGE_OPENDESIGN'));
  assert.deepStrictEqual(nonCanonical, [], 'opendesign 调用点须读 jinteng 规范名 VOYAGE_OPENDESIGN');
});

test('Coarena 已运行面清理（2026-12-24）：活动脚本不得再引用其端点/环境变量/真源', () => {
  const dir = path.join(__dirname, '../scripts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  // 2026-12-24：上游整批关停免费档模型（400 code=model_off，目录已移除），402 名单只剩对本账号
  // （HK）地域封锁的 GPT-6 全家 ⇒ 本账号可用免费档为空 ⇒ 六处调用点的 Coarena 代码整体移除，
  // 服务端 voyage.env 的 VOYAGE_COARENA 行亦已删除（服务不再加载该凭据）。
  // 真源 coarena-free-models.js 保留作留档（不在 scripts 消费面之外被活动脚本引用）。
  const offenders = files.filter((f) => f !== 'coarena-free-models.js' && (
    sources[f].includes("require('./coarena-free-models.js')")
    || sources[f].includes('process.env.VOYAGE_COARENA')
    || sources[f].includes('coarena.ai')
    || /\bCOARENA_[A-Z_]+/.test(sources[f])
  ));
  assert.deepStrictEqual(offenders, [], 'Coarena 已运行面清理，活动脚本不得再引用其端点/环境变量/真源');
});

test('Coarena 真源文件保留作留档，且不再被任何活动脚本 require', () => {
  const dir = path.join(__dirname, '../scripts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  assert.ok(files.includes('coarena-free-models.js'), '真源须留档（恢复时按它回接，含失效形态与候选表）');
  const importers = files.filter((f) => f !== 'coarena-free-models.js' && sources[f].includes("require('./coarena-free-models.js')"));
  assert.deepStrictEqual(importers, [], '真源留档但不得被活动脚本 require（运行面已清理）');
});

test('APINEX 已移除：活动脚本不得再引用端点或环境变量', () => {
  const dir = path.join(__dirname, '../scripts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  const offenders = files.filter((f) => sources[f].includes('api.apinex.bond') || sources[f].includes('VOYAGO_APINEX'));
  assert.deepStrictEqual(offenders, [], 'APINEX 已移除，活动脚本不得再引用端点或环境变量');
});
