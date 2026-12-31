/**
 * Conformance: conformance vectors from the monorepo. A failure means the code is wrong,
 * never the vector.
 *
 * provjup imports log-core rather than porting it, so these tests prove two things: the
 * pinned submodule still reproduces the exported vectors, and log-core reaches this repo
 * only through `src/core/`, unchanged.
 *
 * Covered so far: the pinned SHA-256, hash-chain and signed-checkpoint vectors; the Manifest 2.0
 * chain cases, run through provjup's own activation check (`verifyManifestText`); and the
 * encrypted session key that `.slog.meta` carries. The other fixtures (identity, git, peers,
 * rolling seal, golden bundle) gate code that lands in Tasks 7 and 8.
 */

import { describe, expect, it } from 'vitest';
import {
  chainEntry,
  decryptSessionPrivkey,
  parseManifest,
  sha256Hex,
  signCheckpoint,
  verifyCheckpoint,
} from '../../src/core/index';
import type { Envelope } from '../../src/core/index';
import { verifyManifestText } from '../../src/recorder/activation/manifest-loader';
import checkpointJson from './fixtures/checkpoint.json';
import manifestV2Json from './fixtures/manifest-v2.json';
import sessionKeyJson from './fixtures/session-key.json';
import vectorsJson from './fixtures/vectors.json';

interface Vectors {
  sha256: { input: string; hex: string }[];
  chain: { prev_hash: string; envelope: Envelope; hash: string }[];
}

const vectors = vectorsJson as unknown as Vectors;

describe('conformance: vectors.json', () => {
  it('has vectors to check', () => {
    expect(vectors.sha256.length).toBeGreaterThan(0);
    expect(vectors.chain.length).toBeGreaterThan(0);
  });

  it.each(vectors.sha256)('sha256($input)', ({ input, hex }) => {
    expect(sha256Hex(input)).toBe(hex);
  });

  it.each(vectors.chain)('chainEntry reproduces the pinned hash at seq $envelope.seq', (v) => {
    const entry = chainEntry(v.prev_hash, v.envelope);
    expect(entry.hash).toBe(v.hash);
    expect(entry.prev_hash).toBe(v.prev_hash);
  });
});

describe('conformance: checkpoint.json', () => {
  const { session_pubkey_hex, ...checkpoint } = checkpointJson;

  it('verifies against the session public key', async () => {
    expect(await verifyCheckpoint(checkpoint, session_pubkey_hex)).toBe(true);
  });

  it('is reproduced exactly by signCheckpoint, as the recorder signs', async () => {
    // The exporter signs (128, 'ab' x 32) with session seed 0x04: 32 bytes of 4
    // (tools/export-conformance-vectors.ts, vector 6). Ed25519 signatures are deterministic.
    const signed = await signCheckpoint(
      checkpoint.seq,
      checkpoint.hash,
      new Uint8Array(32).fill(4),
    );
    expect(signed).toEqual(checkpoint);
  });
});

describe('conformance: manifest-v2.json, through provjup activation', () => {
  type ChainExpected = { ok: boolean; kind?: string; course_id?: string };
  const fixture = manifestV2Json as unknown as {
    chain_cases: {
      name: string;
      input: { manifest: unknown; root_pubkey_hex: string };
      expected: ChainExpected;
    }[];
    scope_rejects: { name: string; manifest_json: string }[];
    unknown_keys_ignored: { manifest_json: string; expected: { parses: boolean } };
  };

  it.each(fixture.chain_cases)('$name', async ({ input, expected }) => {
    const result = await verifyManifestText(JSON.stringify(input.manifest), input.root_pubkey_hex);
    if (expected.ok) {
      // A course cert outside its window still verifies: the window is reported, not fatal.
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.course_id).toBe(expected.course_id);
    } else if (expected.kind === 'missing_course_cert') {
      // log-core's parser already refuses a 2.0 manifest without a course cert, so activation
      // stops one step before the chain check, for the same reason.
      expect(result).toEqual({
        ok: false,
        error: {
          kind: 'manifest_parse_error',
          detail: { kind: 'invalid_shape', field: 'course_cert', reason: 'missing' },
        },
      });
    } else if (expected.kind === 'not_manifest_2_0') {
      // provjup refuses anything before Manifest 2.0 before it checks the chain.
      expect(result).toEqual({ ok: false, error: { kind: 'legacy_manifest_unsupported' } });
    } else {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.kind).toBe('manifest_chain_invalid');
        expect((result.error as { detail: { kind: string } }).detail.kind).toBe(expected.kind);
      }
    }
  });

  it.each(fixture.scope_rejects)('refuses to parse $name', async ({ manifest_json }) => {
    const result = await verifyManifestText(
      manifest_json,
      fixture.chain_cases[0]!.input.root_pubkey_hex,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('manifest_parse_error');
  });

  it('ignores unknown keys', () => {
    expect(parseManifest(fixture.unknown_keys_ignored.manifest_json).ok).toBe(
      fixture.unknown_keys_ignored.expected.parses,
    );
  });
});

describe('conformance: session-key.json', () => {
  const v = sessionKeyJson;
  const encrypted = {
    algorithm: v.algorithm as 'xchacha20-poly1305-hkdf-sha256-v1',
    nonce: v.nonce_hex,
    ciphertext: v.ciphertext_hex,
    salt: v.salt_hex,
    info: v.info,
  };

  it('decrypts the session private key with the manifest signature', async () => {
    const privkey = await decryptSessionPrivkey(encrypted, v.manifest_sig);
    expect(Buffer.from(privkey).toString('hex')).toBe(v.privkey_hex);
  });

  it('refuses a different manifest signature', async () => {
    const wrong = v.manifest_sig.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    await expect(decryptSessionPrivkey(encrypted, wrong)).rejects.toThrow();
  });
});
