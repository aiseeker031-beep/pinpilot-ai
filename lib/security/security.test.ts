import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  encryptSecret,
  decryptSecret,
  hashPassword,
  verifyPassword,
  maskSecret,
  sha256Hex,
} from './crypto';
import { validateSafeOutboundUrl, assertSafeOutboundUrl } from './ssrf';
import { resolveConfinedPath } from './auth';

describe('Security: Crypto & Password Hashing', () => {
  it('encrypts and decrypts secrets symmetrically with unique IVs', () => {
    const plaintext = 'sk-test-pinpilot-secret-value-998877';
    const enc1 = encryptSecret(plaintext);
    const enc2 = encryptSecret(plaintext);

    assert.notEqual(enc1, plaintext);
    assert.notEqual(enc1, enc2);
    assert.equal(decryptSecret(enc1), plaintext);
    assert.equal(decryptSecret(enc2), plaintext);
    assert.equal(decryptSecret(null), null);
  });

  it('rejects tampered AES-GCM ciphertext', () => {
    const enc = encryptSecret('sensitive-token');
    const parts = enc.split(':');
    parts[3] = Buffer.from('tampered-payload').toString('base64');
    assert.throws(() => decryptSecret(parts.join(':')));
  });

  it('hashes and verifies passwords with scrypt timing-safe comparison', () => {
    const hash = hashPassword('SuperStrongPass!2026');
    assert.ok(hash.startsWith('scrypt:'));
    assert.equal(verifyPassword('SuperStrongPass!2026', hash), true);
    assert.equal(verifyPassword('WrongPassword!2026', hash), false);
    assert.equal(verifyPassword('anything', 'invalid-hash'), false);
  });

  it('masks secrets without exposing prefix or full key', () => {
    assert.equal(maskSecret(''), '');
    assert.equal(maskSecret('abc'), '••••••');
    assert.equal(maskSecret('sk-live-1234567890abcd'), '••••abcd');
  });

  it('produces deterministic SHA-256 hex digests', () => {
    const a = sha256Hex('pinpilot');
    const b = sha256Hex('pinpilot');
    assert.equal(a, b);
    assert.equal(a.length, 64);
  });
});

describe('Security: SSRF Outbound URL Protection', () => {
  it('allows valid public HTTPS and HTTP URLs', () => {
    const httpsRes = validateSafeOutboundUrl('https://api.pinterest.com/v5/boards');
    assert.equal(httpsRes.valid, true);
    assert.equal(httpsRes.url?.hostname, 'api.pinterest.com');

    const httpRes = validateSafeOutboundUrl('http://example.com/wp-json/wp/v2');
    assert.equal(httpRes.valid, true);
  });

  it('blocks loopback, RFC1918, cloud metadata, IPv6 private, and unsafe schemes', () => {
    const blockedUrls = [
      'http://localhost:3000/api/auth',
      'http://127.0.0.1:8080/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://10.0.0.5/internal',
      'http://172.16.4.2/internal',
      'http://192.168.1.10/wp-json',
      'http://[::1]:3000/',
      'http://[::ffff:127.0.0.1]/secret',
      'http://user:pass@example.com/wp-json',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://example.com/file.txt',
    ];

    for (const url of blockedUrls) {
      const res = validateSafeOutboundUrl(url);
      assert.equal(res.valid, false, `Expected URL to be blocked: ${url}`);
      assert.throws(() => assertSafeOutboundUrl(url));
    }
  });

  it('allows localhost:11434 ONLY when allowLocalOllama AND env flag are enabled', () => {
    const prev = process.env['ALLOW_LOCAL_OLLAMA'];
    try {
      delete process.env['ALLOW_LOCAL_OLLAMA'];
      assert.equal(
        validateSafeOutboundUrl('http://localhost:11434/v1/chat/completions', {
          allowLocalOllama: true,
        }).valid,
        false,
      );

      process.env['ALLOW_LOCAL_OLLAMA'] = 'true';
      assert.equal(
        validateSafeOutboundUrl('http://localhost:11434/v1/chat/completions', {
          allowLocalOllama: true,
        }).valid,
        true,
      );
      // Other ports on localhost must remain blocked even with ALLOW_LOCAL_OLLAMA=true
      assert.equal(
        validateSafeOutboundUrl('http://localhost:3000/api/settings', {
          allowLocalOllama: true,
        }).valid,
        false,
      );
    } finally {
      if (prev === undefined) delete process.env['ALLOW_LOCAL_OLLAMA'];
      else process.env['ALLOW_LOCAL_OLLAMA'] = prev;
    }
  });
});

describe('Security: Confined File Path Resolution', () => {
  it('keeps filenames safely confined inside baseDir', () => {
    const base = '/tmp/pinpilot-uploads';
    const resolved = resolveConfinedPath(base, 'pin_12345.svg');
    assert.equal(resolved, path.resolve(base, 'pin_12345.svg'));
  });

  it('strips directory traversal segments safely', () => {
    const base = '/tmp/pinpilot-uploads';
    const resolved = resolveConfinedPath(base, '../../../etc/passwd');
    assert.ok(resolved.startsWith(path.resolve(base) + path.sep));
    assert.equal(path.basename(resolved), 'passwd');
  });

  it('rejects empty or dot-only names', () => {
    assert.throws(() => resolveConfinedPath('/tmp/pinpilot-uploads', '..'));
    assert.throws(() => resolveConfinedPath('/tmp/pinpilot-uploads', '.'));
    assert.throws(() => resolveConfinedPath('/tmp/pinpilot-uploads', ''));
  });
});
