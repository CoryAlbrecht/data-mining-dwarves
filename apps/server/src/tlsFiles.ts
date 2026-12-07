export type TlsEnv = { TLS_CERT_FILE?: string; TLS_KEY_FILE?: string };

/** The paths of the PEM certificate (chain) and private key the server serves HTTPS with. */
export type TlsFiles = { cert: string; key: string };

/**
 * Where the server's TLS certificate and key live, or `undefined` for plain HTTP. HTTPS is on
 * only when both `TLS_CERT_FILE` and `TLS_KEY_FILE` are set; one without the other throws,
 * naming the missing one. A set but empty value counts as unset.
 */
export function tlsFiles(env: TlsEnv): TlsFiles | undefined {
  const cert = env.TLS_CERT_FILE;
  const key = env.TLS_KEY_FILE;
  if (!cert && !key) return undefined;
  if (!key) throw new Error('TLS_CERT_FILE is set but TLS_KEY_FILE is not; set both for HTTPS, or neither for HTTP.');
  if (!cert) throw new Error('TLS_KEY_FILE is set but TLS_CERT_FILE is not; set both for HTTPS, or neither for HTTP.');
  return { cert, key };
}
