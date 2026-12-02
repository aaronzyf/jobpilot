/**
 * 自带接口模型清单解析。
 *
 * 这段逻辑跨供应商：OpenAI、部分国产网关和自建代理的 `/models` 形状不一样，
 * 下拉框拿不到模型名就只能让用户手填，违背了「读远端列表」的初衷。
 * 下面盯的是形状兼容、去重和异常输入，不测网络。
 */

import assert from 'node:assert/strict'
import { parseLlmModelIds } from '../../src/packages/core/src/settings/models.ts'

let passed = 0
function test(name: string, fn: () => void): void {
  fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

console.log('\n自带接口模型清单')

test('OpenAI 形状：读 data[].id', () => {
  assert.deepEqual(
    parseLlmModelIds(
      JSON.stringify({ object: 'list', data: [{ id: 'gpt-5.2' }, { id: 'deepseek-chat' }] })
    ),
    ['gpt-5.2', 'deepseek-chat']
  )
})

test('字符串数组与 models[].name 也能读', () => {
  assert.deepEqual(parseLlmModelIds(JSON.stringify(['a', 'b'])), ['a', 'b'])
  assert.deepEqual(
    parseLlmModelIds(JSON.stringify({ models: [{ name: 'qwen3:14b' }] })),
    ['qwen3:14b']
  )
})

test('空值、重复项与空白被折掉', () => {
  assert.deepEqual(
    parseLlmModelIds(
      JSON.stringify({ data: [{ id: ' m1 ' }, { id: 'm1' }, { id: '' }, { name: null }, 'm2'] })
    ),
    ['m1', 'm2']
  )
})

test('不是 JSON 或没有模型字段 → 空数组，不抛错', () => {
  assert.deepEqual(parseLlmModelIds('<html>502</html>'), [])
  assert.deepEqual(parseLlmModelIds(JSON.stringify({ data: 'oops' })), [])
})

test('超过 200 个模型时截断，避免下拉被刷爆', () => {
  const data = Array.from({ length: 240 }, (_, i) => ({ id: `m${i}` }))
  const parsed = parseLlmModelIds(JSON.stringify({ data }))
  assert.equal(parsed.length, 200)
  assert.equal(parsed[0], 'm0')
  assert.equal(parsed[199], 'm199')
})

console.log(`  ${passed} 项通过，0 项失败\n`)
