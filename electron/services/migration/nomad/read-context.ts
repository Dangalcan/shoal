/**
 * Read context
 *
 * What the readers of a job share: the warnings they raise, each worded in
 * one place, and the two rules of RawObject turned into warnings
 * (`reportUnsupported`, `finish`).
 */

import { RawObject } from './raw-object';
import { UNSUPPORTED_HINTS, isImplicitConstraint } from './nomad-fields';
import type { NomadConstraint } from './nomad-job-types';
import type { NomadWarningCode, WarningCollector } from './warnings';

/** The input is not a Nomad job; the message says why, for the user. */
export class NomadJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NomadJobError';
  }
}

export class ReadContext {
  constructor(private readonly warnings: WarningCollector) {}

  warn(code: NomadWarningCode, origin: string, message: string): void {
    this.warnings.add(code, { origin }, message);
  }

  /** A feature that is known and has no manifest. */
  unsupported(feature: string, origin: string): void {
    const hint = UNSUPPORTED_HINTS[feature];
    this.warn(
      'nomad.unsupported',
      origin,
      `${feature} is not converted.${hint ? ` ${hint}` : ''}`
    );
  }

  /** Raises `nomad.unsupported` for every field of `features` that is set. */
  reportUnsupported(
    raw: RawObject,
    features: Record<string, string>,
    origin: string
  ): void {
    for (const [field, feature] of Object.entries(features)) {
      if (raw.isSet(field)) this.unsupported(feature, origin);
    }
  }

  /** A block about how Nomad keeps tasks running that is not the default. */
  policy(name: string, origin: string): void {
    this.warn(
      'nomad.policy',
      origin,
      `${name} differs from Nomad's defaults and is not converted. Kubernetes restarts and replaces pods by its own rules.`
    );
  }

  vault(origin: string): void {
    this.warn(
      'nomad.vault',
      origin,
      'Vault is not converted: the pod gets no token and no secrets from it. Use the Vault Agent injector, the Secrets Store CSI driver or External Secrets.'
    );
  }

  consul(origin: string): void {
    this.warn(
      'nomad.consul',
      origin,
      'Consul is not converted (Connect sidecars, upstreams, gateways, namespaces). Other pods reach this one through its Service; a service mesh takes the place of Connect.'
    );
  }

  /**
   * Reports the fields of `raw` that are set and that nothing read. `block`
   * names the part of the job `raw` is, when it is not the origin itself.
   */
  finish(raw: RawObject, origin: string, block?: string): void {
    for (const field of raw.unread()) {
      this.warn(
        'nomad.unknown-field',
        origin,
        `"${field}"${block ? ` of ${block}` : ''} is not a field this version of Shoal knows. Nothing was generated for it.`
      );
    }
  }
}

/** Constraints of a job, group or task, without the ones a server adds. */
export function readConstraints(raw: RawObject): NomadConstraint[] {
  return raw
    .objects('Constraints')
    .map((constraint) => ({
      attribute: constraint.string('LTarget') ?? '',
      operator: constraint.string('Operand') ?? '=',
      value: constraint.string('RTarget') ?? '',
    }))
    .filter((constraint) => !isImplicitConstraint(constraint.attribute));
}
