import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

type Row = { name: string; expected: string; passed: boolean; result: string };

test('TLS 对照接口复现四组握手差异', { timeout: 30_000 }, async (t) => {
  const base = resolve('.prototype');
  mkdirSync(base, { recursive: true });
  const runtime = mkdtempSync(join(base, 'tls-compare-'));
  const child = spawn(process.execPath, ['app/server/main.ts'], {
    env: { ...process.env, COURSE_PORT: '0', COURSE_API_PORT: '0', COURSE_RUNTIME_DIR: runtime },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const exit = once(child, 'exit');
  t.after(async () => {
    child.kill();
    await exit;
    if (dirname(resolve(runtime)) === base) rmSync(runtime, { recursive: true, force: true });
  });

  const diagnostics: string[] = [];
  child.stderr.setEncoding('utf8').on('data', (data: string) => diagnostics.push(data));
  const origin = await new Promise<string>((resolveOrigin, reject) => {
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (data: string) => {
      output += data;
      const url = output.match(/数字认证课程应用：(http:\/\/127\.0\.0\.1:\d+\/)/)?.[1];
      if (url) resolveOrigin(new URL(url).origin);
    });
    void exit.then(([status]) => reject(new Error('应用提前退出：' + status + ' ' + diagnostics.join(''))));
  });

  async function compare(originHeader = origin): Promise<Row[]> {
    const response = await fetch(origin + '/api/compare', {
      method: 'POST',
      headers: { Origin: originHeader, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const text = await response.text();
    assert.equal(response.status, 200, 'compare：' + text);
    const body = JSON.parse(text) as { results: Row[] };
    assert.ok(Array.isArray(body.results), 'compare 应返回 results 数组');
    return body.results;
  }

  const forged = await fetch(origin + '/api/compare', {
    method: 'POST',
    headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(forged.status, 403, '来源不符的请求应被拒绝');

  const rows = await compare();
  assert.equal(rows.length, 4, '应有四条对照结果');

  const [single, mutual, untrusted, trusted] = rows;
  assert.equal(single.name, 'CA 签发 · 单向 TLS');
  assert.equal(mutual.name, 'CA 签发 · 双向 TLS');
  assert.equal(untrusted.name, '自签名 · 默认信任');
  assert.equal(trusted.name, '自签名 · 显式信任');

  assert.equal(single.expected, '无客户端证书可连接');
  assert.equal(mutual.expected, '无客户端证书被拒绝');
  assert.equal(untrusted.expected, '不受信的服务端证书被拒绝');
  assert.equal(trusted.expected, '指定信任该证书后可连接');

  assert.equal(single.passed, true, '场景一应通过：' + single.result);
  assert.match(single.result, /^TLSv1\.3/, '单向 TLS 应协商到 TLS 1.3');
  assert.match(single.result, /TLS_[A-Z0-9_]+/, '结果应包含实际协商的密码套件');
  assert.match(single.result, /HTTP 200$/, '单向 TLS 应返回 200');

  assert.equal(mutual.passed, true, '场景二应通过：' + mutual.result);
  assert.match(mutual.result, /CERTIFICATE_REQUIRED|HANDSHAKE_FAILURE/, '缺少客户端证书应握手失败');

  assert.equal(untrusted.passed, true, '场景三应通过：' + untrusted.result);
  assert.match(untrusted.result, /SELF_SIGNED/, '默认信任库应拒绝自签名证书');

  assert.equal(trusted.passed, true, '场景四应通过：' + trusted.result);
  assert.match(trusted.result, /HTTP 200$/, '显式信任后应连接成功');

  assert.notEqual(untrusted.result, trusted.result, '同一张证书在两种信任配置下结果必须不同');

  const again = await compare();
  assert.deepEqual(again.map((row) => row.passed), [true, true, true, true], '重复调用应稳定通过');
});
