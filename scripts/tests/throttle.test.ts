/**
 * 抓取节流的回归测试。
 *
 * 这个模块的价值全在边界上：正常路径（没冷却、间隔也够）谁写都对，出错的是
 * 「刚好等于最小间隔」「退避指数涨到溢出」「系统时钟被回拨」这几处。所以下面
 * 每条断言都盯着一个具体的边界，而不是再测一遍 happy path。
 *
 * 全部是纯函数，不碰数据库也不碰网络。
 */

import assert from 'node:assert/strict'
import {
  DEFAULT_THROTTLE,
  decideThrottle,
  describeWait,
  failureThrottle,
  resolveThrottle,
  retryAfterOf,
  successThrottle
} from '../../src/packages/core/src/source/throttle.ts'
import type { ThrottleState } from '../../src/packages/core/src/source/throttle.ts'

const NOW = 1_700_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN

/** 干净状态：从没跑过、没有冷却 */
const fresh: ThrottleState = {
  lastRunAt: null,
  cooldownUntil: null,
  cooldownReason: null,
  failStreak: 0
}

const POLICY = resolveThrottle({ minIntervalSec: 60, backoffBaseMs: MIN, backoffMaxMs: 30 * MIN })

let passed = 0
function test(name: string, fn: () => void): void {
  fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

console.log('\n抓取节流')

test('从未跑过 → 放行', () => {
  assert.deepEqual(decideThrottle(NOW, fresh, POLICY), { allowed: true })
})

test('冷却未到期 → 拒绝，并给出剩余毫秒', () => {
  const state: ThrottleState = {
    ...fresh,
    cooldownUntil: NOW + 4 * HOUR,
    cooldownReason: 'rate_limited',
    failStreak: 1
  }
  const d = decideThrottle(NOW, state, POLICY)
  assert.equal(d.allowed, false)
  assert.equal(d.allowed === false && d.reason, 'rate_limited')
  assert.equal(d.allowed === false && d.retryAfterMs, 4 * HOUR)
})

test('冷却刚好到期 → 放行（不等到毫秒都过去）', () => {
  const state: ThrottleState = { ...fresh, cooldownUntil: NOW, cooldownReason: 'rate_limited' }
  assert.deepEqual(decideThrottle(NOW, state, POLICY), { allowed: true })
})

test('冷却没有成因（老数据）→ 按退避处理，不说成站点限流', () => {
  const state: ThrottleState = { ...fresh, cooldownUntil: NOW + MIN, cooldownReason: null }
  const d = decideThrottle(NOW, state, POLICY)
  assert.equal(d.allowed === false && d.reason, 'backoff')
})

test('距上次不足最小间隔 → 拒绝，剩余时间是差值', () => {
  const state: ThrottleState = { ...fresh, lastRunAt: NOW - 20_000 }
  const d = decideThrottle(NOW, state, POLICY)
  assert.equal(d.allowed, false)
  assert.equal(d.allowed === false && d.reason, 'interval')
  assert.equal(d.allowed === false && d.retryAfterMs, 40_000)
})

test('刚好等于最小间隔 → 放行', () => {
  const state: ThrottleState = { ...fresh, lastRunAt: NOW - POLICY.minIntervalSec * 1000 }
  assert.deepEqual(decideThrottle(NOW, state, POLICY), { allowed: true })
})

test('系统时钟被回拨（now 早于 lastRunAt）→ 放行，不卡死', () => {
  const state: ThrottleState = { ...fresh, lastRunAt: NOW + 6 * HOUR }
  assert.deepEqual(decideThrottle(NOW, state, POLICY), { allowed: true })
})

test('上游给了 Retry-After → 完全采信，不叠加指数退避', () => {
  const next = failureThrottle(NOW, fresh, POLICY, 14_392_000)
  assert.equal(next.cooldownUntil, NOW + 14_392_000)
  assert.equal(next.cooldownReason, 'rate_limited')
  assert.equal(next.failStreak, 1)
})

test('上游说等 0 毫秒 → 当成没给，走本地退避', () => {
  const next = failureThrottle(NOW, fresh, POLICY, 0)
  assert.equal(next.cooldownReason, 'backoff')
  assert.equal(next.cooldownUntil, NOW + MIN)
})

test('连续失败按 2 的幂递增：1 分钟 / 2 分钟 / 4 分钟', () => {
  const one = failureThrottle(NOW, fresh, POLICY)
  assert.equal(one.cooldownUntil! - NOW, MIN)

  const two = failureThrottle(NOW, { ...fresh, failStreak: 1 }, POLICY)
  assert.equal(two.cooldownUntil! - NOW, 2 * MIN)

  const three = failureThrottle(NOW, { ...fresh, failStreak: 2 }, POLICY)
  assert.equal(three.cooldownUntil! - NOW, 4 * MIN)
})

test('退避封顶：连败 20 次不会算出天文数字', () => {
  const next = failureThrottle(NOW, { ...fresh, failStreak: 20 }, POLICY)
  assert.equal(next.cooldownUntil! - NOW, POLICY.backoffMaxMs)
})

test('成功 → 冷却与失败计数一起清零', () => {
  assert.deepEqual(successThrottle(), {
    cooldownUntil: null,
    cooldownReason: null,
    failStreak: 0
  })
})

test('retryAfterOf 用鸭子类型认字段，不认 instanceof', () => {
  assert.equal(retryAfterOf({ retryAfterMs: 5000 }), 5000)
  assert.equal(retryAfterOf(new Error('boom')), undefined)
  assert.equal(retryAfterOf(null), undefined)
  assert.equal(retryAfterOf('14392'), undefined)
  assert.equal(retryAfterOf({ retryAfterMs: '5000' }), undefined)
  assert.equal(retryAfterOf({ retryAfterMs: -1 }), undefined)
  assert.equal(retryAfterOf({ retryAfterMs: Infinity }), undefined)
})

test('适配器只声明一项时，其余走缺省', () => {
  const merged = resolveThrottle({ minIntervalSec: 180 })
  assert.equal(merged.minIntervalSec, 180)
  assert.equal(merged.backoffBaseMs, DEFAULT_THROTTLE.backoffBaseMs)
  assert.equal(merged.backoffMaxMs, DEFAULT_THROTTLE.backoffMaxMs)
})

test('没声明 throttle 的渠道用整套缺省值', () => {
  assert.deepEqual(resolveThrottle(undefined), DEFAULT_THROTTLE)
})

test('describeWait 在进位处不出现「60 秒」「60 分钟」', () => {
  assert.equal(describeWait(59_000), '59 秒')
  assert.equal(describeWait(60_000), '1 分钟')
  // 3599 秒向上取整成 60 分钟，再进成「1 小时」。故意向上取整：
  // 高估等待时间是安全的（用户不会提前点然后被拒），低估才会。
  assert.equal(describeWait(3_599_000), '1 小时')
  assert.equal(describeWait(3_600_000), '1 小时')
  assert.equal(describeWait(3 * HOUR + 58 * MIN), '3 小时 58 分')
  assert.equal(describeWait(0), '0 秒')
  // 负数（时钟回拨后算出来的）不应该显示成「-5 秒」
  assert.equal(describeWait(-5000), '0 秒')
})

console.log(`\n全部通过：${passed} 项\n`)
