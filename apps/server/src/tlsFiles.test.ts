import { describe, expect, it } from 'vitest';
import { tlsFiles } from './tlsFiles.ts';

describe('tlsFiles', () => {
  it('serves plain HTTP with neither setting', () => {
    expect(tlsFiles({})).toBeUndefined();
  });

  it('serves HTTPS from the certificate and key files when both are set', () => {
    expect(tlsFiles({ TLS_CERT_FILE: '/config/tls/cert.pem', TLS_KEY_FILE: '/config/tls/key.pem' })).toEqual({
      cert: '/config/tls/cert.pem',
      key: '/config/tls/key.pem',
    });
  });

  it('treats a set but empty value (`TLS_KEY_FILE=` in an env file) as unset', () => {
    expect(tlsFiles({ TLS_CERT_FILE: '', TLS_KEY_FILE: '' })).toBeUndefined();
  });

  it('refuses a certificate without a key, naming the missing TLS_KEY_FILE', () => {
    expect(() => tlsFiles({ TLS_CERT_FILE: '/config/tls/cert.pem' })).toThrow(
      'TLS_CERT_FILE is set but TLS_KEY_FILE is not',
    );
  });

  it('refuses a key without a certificate, naming the missing TLS_CERT_FILE', () => {
    expect(() => tlsFiles({ TLS_KEY_FILE: '/config/tls/key.pem', TLS_CERT_FILE: '' })).toThrow(
      'TLS_KEY_FILE is set but TLS_CERT_FILE is not',
    );
  });
});
