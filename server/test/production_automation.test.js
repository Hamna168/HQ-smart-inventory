import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TENANT_ROLES, PLATFORM_ADMIN_ROLES, requireRole, requirePlatformAdmin } from '../src/middleware/auth.js';
import { evaluateSubscriptionTransition } from '../src/jobs/subscriptionLifecycleJob.js';
import { computeExponentialSmoothingVelocity } from '../src/services/forecastingService.js';
import { computeZScores } from '../src/services/anomalyService.js';

function runMiddleware(mw, user) {
  return new Promise((resolve) => {
    const req = { user };
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.body = data;
        resolve({ nextCalled: false, statusCode: this.statusCode, body: data });
      },
    };
    mw(req, res, () => resolve({ nextCalled: true, statusCode: 200, body: null }));
  });
}

describe('Production Automation, RBAC Separation & Lifecycle Suite', () => {
  it('excludes platform admin/SuperAdmin from assignable tenant roles', () => {
    assert.deepStrictEqual(TENANT_ROLES, [
      'OrganizationOwner',
      'WarehouseManager',
      'SalesRepresentative',
      'Accountant',
    ]);
    assert.strictEqual(TENANT_ROLES.includes('admin'), false);
    assert.strictEqual(TENANT_ROLES.includes('Admin'), false);
    assert.strictEqual(TENANT_ROLES.includes('SuperAdmin'), false);
    assert.strictEqual(PLATFORM_ADMIN_ROLES.includes('SuperAdmin'), true);
  });

  it('allows OrganizationOwner on tenant management routes but blocks on platform SuperAdmin routes', async () => {
    const tenantAllowed = await runMiddleware(requireRole('OrganizationOwner', 'admin'), {
      id: 'u1',
      role: 'OrganizationOwner',
    });
    assert.strictEqual(tenantAllowed.nextCalled, true);

    const platformDenied = await runMiddleware(requirePlatformAdmin, {
      id: 'u1',
      role: 'OrganizationOwner',
    });
    assert.strictEqual(platformDenied.nextCalled, false);
    assert.strictEqual(platformDenied.statusCode, 403);

    const superAllowed = await runMiddleware(requirePlatformAdmin, {
      id: 'admin1',
      role: 'SuperAdmin',
    });
    assert.strictEqual(superAllowed.nextCalled, true);
  });

  it('transitions expired TRIAL/ACTIVE to GRACE_PERIOD then SUSPENDED non-destructively', () => {
    const periodEnd = new Date('2026-12-10T00:00:00.000Z');
    const graceEnd = new Date('2026-12-13T00:00:00.000Z');

    const active = { status: 'TRIAL', currentPeriodEnd: periodEnd, gracePeriodEnd: graceEnd };
    assert.strictEqual(evaluateSubscriptionTransition(active, new Date('2026-12-09T00:00:00.000Z')), null);

    const toGrace = evaluateSubscriptionTransition(active, new Date('2026-12-11T00:00:00.000Z'));
    assert.ok(toGrace);
    assert.strictEqual(toGrace.nextStatus, 'GRACE_PERIOD');

    const toSuspended = evaluateSubscriptionTransition(
      { status: 'GRACE_PERIOD', currentPeriodEnd: periodEnd, gracePeriodEnd: graceEnd },
      new Date('2026-12-14T00:00:00.000Z')
    );
    assert.ok(toSuspended);
    assert.strictEqual(toSuspended.nextStatus, 'SUSPENDED');
  });

  it('computes exponential smoothing sales velocity accurately', () => {
    const v = computeExponentialSmoothingVelocity([2, 2, 2, 2, 10], 0.5);
    assert.ok(v > 5 && v < 7, `Expected smoothed velocity between 5 and 7, got ${v}`);
    assert.strictEqual(computeExponentialSmoothingVelocity([]), 0);
  });

  it('detects statistical outlier z-scores for anomaly alerting', () => {
    const scores = computeZScores([10, 10, 10, 10, 10, 100]);
    assert.ok(scores[5] >= 2.0, `Expected outlier z-score >= 2.0, got ${scores[5]}`);
    assert.ok(Math.abs(scores[0]) < 1.0);
  });
});
