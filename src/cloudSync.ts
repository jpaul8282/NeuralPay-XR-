import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {auth, db, googleProvider, handleFirestoreError, OperationType} from './firebase.ts';
import type {
  FraudGuardEvent,
  ScheduledPayment,
  StandingOrderExecution,
  TransferRecord,
} from './types.ts';
import type {PersistedState} from './state.ts';

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}-${Date.now()}`;
}

function sanitizeRefCode(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32);
  return cleaned.length > 0 ? cleaned : 'NPX-SYNC';
}

function isVerifiedUser(user: User | null): user is User {
  return Boolean(user && user.uid && user.emailVerified);
}

const docWriteChains = new Map<string, Promise<void>>();

/**
 * Serializes concurrent read-then-write upserts targeting the same Firestore path
 * so two rapid calls (e.g. payout record create followed immediately by gateway
 * tracking attach) never race into a duplicate setDoc that fails immutable/update rules.
 */
function withDocLock(path: string, task: () => Promise<void>): Promise<void> {
  const prev = docWriteChains.get(path) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  const tracked = next.finally(() => {
    if (docWriteChains.get(path) === tracked) {
      docWriteChains.delete(path);
    }
  });
  docWriteChains.set(path, tracked);
  return next;
}

export function subscribeAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  if (isVerifiedUser(result.user)) {
    await syncUserProfile(result.user);
  }
  return result.user;
}

export async function signOutAccount(): Promise<void> {
  await signOut(auth);
}

export async function syncUserProfile(user: User): Promise<void> {
  if (!isVerifiedUser(user)) return;
  const uid = user.uid;
  const path = `users/${uid}/profile/info`;
  const ref = doc(db, 'users', uid, 'profile', 'info');
  try {
    const snap = await getDoc(ref);
    const email = (user.email || 'user@neuralpay.local').slice(0, 200);
    const displayName = (user.displayName || email.split('@')[0] || 'Treasury User').slice(0, 120);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        email,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email,
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CloudSnapshot {
  payouts: TransferRecord[];
  standingOrders: ScheduledPayment[];
  executions: StandingOrderExecution[];
  auditEvents: FraudGuardEvent[];
}

export async function pullCloudSnapshot(user: User): Promise<CloudSnapshot> {
  if (!isVerifiedUser(user)) {
    return {payouts: [], standingOrders: [], executions: [], auditEvents: []};
  }
  const uid = user.uid;

  const payoutsPath = `users/${uid}/payouts`;
  const ordersPath = `users/${uid}/standingOrders`;
  const execsPath = `users/${uid}/executions`;
  const auditPath = `users/${uid}/auditEvents`;

  let payouts: TransferRecord[] = [];
  let standingOrders: ScheduledPayment[] = [];
  let executions: StandingOrderExecution[] = [];
  let auditEvents: FraudGuardEvent[] = [];

  try {
    const snap = await getDocs(
      query(collection(db, payoutsPath), where('ownerId', '==', uid), limit(40)),
    );
    payouts = snap.docs
      .map((d) => {
        const x = d.data();
        const rec: TransferRecord = {
          id: d.id,
          timestamp: Number(x.timestamp ?? Date.now()),
          railId: (x.railId ?? 'sepa_instant') as TransferRecord['railId'],
          railLabel: String(x.railLabel ?? 'SEPA INSTANT'),
          recipient: String(x.recipient ?? ''),
          destinationMasked: String(x.destinationMasked ?? ''),
          amountEur: Number(x.amountEur ?? 0),
          sourceAmount: Number(x.sourceAmount ?? 0),
          sourceAsset: (x.sourceAsset ?? 'EUR') as TransferRecord['sourceAsset'],
          feeEur: Number(x.feeEur ?? 0),
          netEur: Number(x.netEur ?? 0),
          liveMode: Boolean(x.liveMode),
          status: (x.status ?? 'Settled') as TransferRecord['status'],
          refCode: String(x.refCode ?? 'NPX-SYNC'),
          ...(x.targetCurrency ? {targetCurrency: x.targetCurrency as TransferRecord['targetCurrency']} : {}),
          ...(x.bic ? {bic: String(x.bic)} : {}),
          ...(x.bankName ? {bankName: String(x.bankName)} : {}),
          ...(x.remittanceRef ? {remittanceRef: String(x.remittanceRef)} : {}),
          ...(x.gatewayPayoutId ? {gatewayPayoutId: String(x.gatewayPayoutId)} : {}),
          ...(x.gatewayStatus ? {gatewayStatus: x.gatewayStatus as TransferRecord['gatewayStatus']} : {}),
          ...(x.gatewayRail ? {gatewayRail: x.gatewayRail as TransferRecord['gatewayRail']} : {}),
        };
        return rec;
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, payoutsPath);
  }

  try {
    const snap = await getDocs(
      query(collection(db, ordersPath), where('ownerId', '==', uid), limit(25)),
    );
    standingOrders = snap.docs
      .map((d) => {
        const x = d.data();
        const order: ScheduledPayment = {
          id: d.id,
          label: String(x.label ?? ''),
          recipient: String(x.recipient ?? ''),
          iban: String(x.iban ?? ''),
          bic: String(x.bic ?? ''),
          amountEur: Number(x.amountEur ?? 0),
          frequency: (x.frequency ?? 'monthly') as ScheduledPayment['frequency'],
          rail: (x.rail ?? 'sepa_instant') as ScheduledPayment['rail'],
          currency: (x.currency ?? 'EUR') as ScheduledPayment['currency'],
          remittanceRef: String(x.remittanceRef ?? ''),
          nextDueAt: Number(x.nextDueAt ?? Date.now()),
          enabled: Boolean(x.enabled),
          ...(typeof x.dayOfMonth === 'number' ? {dayOfMonth: x.dayOfMonth} : {}),
          ...(typeof x.lastRunAt === 'number' ? {lastRunAt: x.lastRunAt} : {}),
          ...(x.lastValidationStatus ? {lastValidationStatus: x.lastValidationStatus as 'verified' | 'failed'} : {}),
          ...(x.lastValidationNote ? {lastValidationNote: String(x.lastValidationNote)} : {}),
          ...(typeof x.executionCount === 'number' ? {executionCount: x.executionCount} : {}),
          ...(typeof x.retryCount === 'number' ? {retryCount: x.retryCount} : {}),
          ...(typeof x.maxRetries === 'number' ? {maxRetries: x.maxRetries} : {}),
          ...(typeof x.retryQueued === 'boolean' ? {retryQueued: x.retryQueued} : {}),
          ...(x.lastError ? {lastError: String(x.lastError)} : {}),
          ...(typeof x.nextRetryAt === 'number' ? {nextRetryAt: x.nextRetryAt} : {}),
        };
        return order;
      })
      .sort((a, b) => a.nextDueAt - b.nextDueAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, ordersPath);
  }

  try {
    const snap = await getDocs(
      query(collection(db, execsPath), where('ownerId', '==', uid), limit(80)),
    );
    executions = snap.docs
      .map((d) => {
        const x = d.data();
        const ex: StandingOrderExecution = {
          id: d.id,
          orderId: String(x.orderId ?? ''),
          orderLabel: String(x.orderLabel ?? ''),
          executedAt: Number(x.executedAt ?? Date.now()),
          rail: (x.rail ?? 'sepa_instant') as StandingOrderExecution['rail'],
          recipient: String(x.recipient ?? ''),
          destinationMasked: String(x.destinationMasked ?? ''),
          amountEur: Number(x.amountEur ?? 0),
          currency: (x.currency ?? 'EUR') as StandingOrderExecution['currency'],
          bic: String(x.bic ?? ''),
          status: (x.status ?? 'succeeded') as StandingOrderExecution['status'],
          validationNote: String(x.validationNote ?? ''),
          ...(x.refCode ? {refCode: String(x.refCode)} : {}),
        };
        return ex;
      })
      .sort((a, b) => b.executedAt - a.executedAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, execsPath);
  }

  try {
    const snap = await getDocs(
      query(collection(db, auditPath), where('ownerId', '==', uid), limit(80)),
    );
    auditEvents = snap.docs
      .map((d) => {
        const x = d.data();
        const ev: FraudGuardEvent = {
          id: d.id,
          timestamp: Number(x.timestamp ?? Date.now()),
          ruleId: String(x.ruleId ?? 'FG-000'),
          severity: (x.severity ?? 'BLOCK') as FraudGuardEvent['severity'],
          action: String(x.action ?? ''),
          reason: String(x.reason ?? ''),
          ...(x.targetMasked ? {targetMasked: String(x.targetMasked)} : {}),
        };
        return ev;
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, auditPath);
  }

  return {payouts, standingOrders, executions, auditEvents};
}

function buildPayoutPayload(uid: string, rec: TransferRecord, includeCreatedAt: boolean) {
  const safeNum = (v: unknown, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const payload: Record<string, unknown> = {
    ownerId: uid,
    refCode: sanitizeRefCode(rec.refCode),
    timestamp: Math.max(1, Math.floor(safeNum(rec.timestamp, Date.now()))),
    railId: String(rec.railId).slice(0, 32),
    railLabel: String(rec.railLabel || 'SEPA').slice(0, 48),
    recipient: String(rec.recipient || 'Beneficiary').slice(0, 100),
    destinationMasked: String(rec.destinationMasked || '').slice(0, 64),
    amountEur: Math.min(10000000, Math.max(0, safeNum(rec.amountEur, 0))),
    sourceAmount: Math.max(0, safeNum(rec.sourceAmount, 0)),
    sourceAsset: rec.sourceAsset,
    feeEur: Math.min(100000, Math.max(0, safeNum(rec.feeEur, 0))),
    netEur: Math.min(10000000, Math.max(0, safeNum(rec.netEur, 0))),
    liveMode: Boolean(rec.liveMode),
    status: rec.status,
    updatedAt: serverTimestamp(),
  };
  if (includeCreatedAt) payload.createdAt = serverTimestamp();
  if (rec.targetCurrency) payload.targetCurrency = rec.targetCurrency;
  if (rec.bic) payload.bic = rec.bic.slice(0, 16);
  if (rec.bankName) payload.bankName = rec.bankName.slice(0, 80);
  if (rec.remittanceRef) payload.remittanceRef = rec.remittanceRef.slice(0, 140);
  if (rec.gatewayPayoutId) payload.gatewayPayoutId = rec.gatewayPayoutId.slice(0, 80);
  if (rec.gatewayStatus) payload.gatewayStatus = rec.gatewayStatus;
  if (rec.gatewayRail) payload.gatewayRail = rec.gatewayRail;
  return payload;
}

export async function upsertPayoutDoc(user: User | null, rec: TransferRecord): Promise<void> {
  if (!isVerifiedUser(user)) return;
  const id = sanitizeId(rec.id, 'tx');
  const path = `users/${user.uid}/payouts/${id}`;
  const ref = doc(db, 'users', user.uid, 'payouts', id);
  return withDocLock(path, async () => {
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, buildPayoutPayload(user.uid, rec, true));
      } else {
        const updatePayload: Record<string, unknown> = {
          status: rec.status,
          updatedAt: serverTimestamp(),
        };
        if (rec.gatewayPayoutId) updatePayload.gatewayPayoutId = rec.gatewayPayoutId.slice(0, 80);
        if (rec.gatewayStatus) updatePayload.gatewayStatus = rec.gatewayStatus;
        if (rec.gatewayRail) updatePayload.gatewayRail = rec.gatewayRail;
        await updateDoc(ref, updatePayload);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  });
}

function buildStandingOrderPayload(
  uid: string,
  order: ScheduledPayment,
  includeCreatedAt: boolean,
) {
  const payload: Record<string, unknown> = {
    ownerId: uid,
    label: String(order.label || 'Standing Order').slice(0, 60),
    recipient: String(order.recipient || 'Beneficiary').slice(0, 100),
    iban: String(order.iban || '').replace(/\s+/g, '').toUpperCase().slice(0, 48),
    bic: String(order.bic || 'DEUTDEFFXXX').replace(/\s+/g, '').toUpperCase().slice(0, 16),
    amountEur: Math.min(100000, Math.max(1, Number(order.amountEur || 1))),
    frequency: order.frequency,
    rail: order.rail ?? 'sepa_instant',
    currency: order.currency ?? 'EUR',
    remittanceRef: String(order.remittanceRef || '').slice(0, 140),
    nextDueAt: Math.max(1, Math.floor(order.nextDueAt || Date.now())),
    enabled: Boolean(order.enabled),
    updatedAt: serverTimestamp(),
  };
  if (includeCreatedAt) payload.createdAt = serverTimestamp();
  if (typeof order.dayOfMonth === 'number') {
    payload.dayOfMonth = Math.min(28, Math.max(1, Math.round(order.dayOfMonth)));
  }
  if (typeof order.lastRunAt === 'number' && order.lastRunAt >= 0) {
    payload.lastRunAt = Math.floor(order.lastRunAt);
  }
  if (order.lastValidationStatus) {
    payload.lastValidationStatus = order.lastValidationStatus;
  }
  if (order.lastValidationNote) {
    payload.lastValidationNote = order.lastValidationNote.slice(0, 200);
  }
  if (typeof order.executionCount === 'number' && order.executionCount >= 0) {
    payload.executionCount = Math.min(100000, Math.floor(order.executionCount));
  }
  if (typeof order.retryCount === 'number' && order.retryCount >= 0) {
    payload.retryCount = Math.min(20, Math.floor(order.retryCount));
  }
  if (typeof order.maxRetries === 'number' && order.maxRetries >= 1) {
    payload.maxRetries = Math.min(10, Math.floor(order.maxRetries));
  }
  if (typeof order.retryQueued === 'boolean') {
    payload.retryQueued = order.retryQueued;
  }
  if (typeof order.lastError === 'string') {
    payload.lastError = order.lastError.slice(0, 240);
  }
  if (typeof order.nextRetryAt === 'number' && order.nextRetryAt >= 0) {
    payload.nextRetryAt = Math.floor(order.nextRetryAt);
  }
  return payload;
}

export async function upsertStandingOrderDoc(
  user: User | null,
  order: ScheduledPayment,
): Promise<void> {
  if (!isVerifiedUser(user)) return;
  const id = sanitizeId(order.id, 'sched');
  const path = `users/${user.uid}/standingOrders/${id}`;
  const ref = doc(db, 'users', user.uid, 'standingOrders', id);
  return withDocLock(path, async () => {
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, buildStandingOrderPayload(user.uid, order, true));
      } else {
        const updatePayload: Record<string, unknown> = {
          label: String(order.label || 'Standing Order').slice(0, 60),
          recipient: String(order.recipient || 'Beneficiary').slice(0, 100),
          iban: String(order.iban || '').replace(/\s+/g, '').toUpperCase().slice(0, 48),
          bic: String(order.bic || 'DEUTDEFFXXX').replace(/\s+/g, '').toUpperCase().slice(0, 16),
          amountEur: Math.min(100000, Math.max(1, Number(order.amountEur || 1))),
          frequency: order.frequency,
          rail: order.rail ?? 'sepa_instant',
          currency: order.currency ?? 'EUR',
          remittanceRef: String(order.remittanceRef || '').slice(0, 140),
          nextDueAt: Math.max(1, Math.floor(order.nextDueAt || Date.now())),
          enabled: Boolean(order.enabled),
          updatedAt: serverTimestamp(),
        };
        if (typeof order.dayOfMonth === 'number') {
          updatePayload.dayOfMonth = Math.min(28, Math.max(1, Math.round(order.dayOfMonth)));
        }
        if (order.lastValidationStatus) {
          updatePayload.lastValidationStatus = order.lastValidationStatus;
        }
        if (order.lastValidationNote) {
          updatePayload.lastValidationNote = order.lastValidationNote.slice(0, 200);
        }
        if (typeof order.retryCount === 'number' && order.retryCount >= 0) {
          updatePayload.retryCount = Math.min(20, Math.floor(order.retryCount));
        }
        if (typeof order.maxRetries === 'number' && order.maxRetries >= 1) {
          updatePayload.maxRetries = Math.min(10, Math.floor(order.maxRetries));
        }
        if (typeof order.retryQueued === 'boolean') {
          updatePayload.retryQueued = order.retryQueued;
        }
        if (typeof order.lastError === 'string') {
          updatePayload.lastError = order.lastError.slice(0, 240);
        }
        if (typeof order.nextRetryAt === 'number' && order.nextRetryAt >= 0) {
          updatePayload.nextRetryAt = Math.floor(order.nextRetryAt);
        }
        await updateDoc(ref, updatePayload);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  });
}

export async function recordStandingOrderExecutionDoc(
  user: User | null,
  order: ScheduledPayment,
  exec: StandingOrderExecution,
): Promise<void> {
  if (!isVerifiedUser(user)) return;
  const orderId = sanitizeId(order.id, 'sched');
  const execId = sanitizeId(exec.id, 'sox');
  const execPath = `users/${user.uid}/executions/${execId}`;
  const orderPath = `users/${user.uid}/standingOrders/${orderId}`;

  try {
    const execPayload: Record<string, unknown> = {
      ownerId: user.uid,
      orderId,
      orderLabel: String(exec.orderLabel || '').slice(0, 60),
      executedAt: Math.max(1, Math.floor(exec.executedAt || Date.now())),
      rail: exec.rail,
      recipient: String(exec.recipient || '').slice(0, 100),
      destinationMasked: String(exec.destinationMasked || '').slice(0, 64),
      amountEur: Math.min(1000000, Math.max(0, Number(exec.amountEur || 0))),
      currency: exec.currency,
      bic: String(exec.bic || '').slice(0, 16),
      status: exec.status,
      validationNote: String(exec.validationNote || '').slice(0, 240),
      createdAt: serverTimestamp(),
    };
    if (exec.refCode) execPayload.refCode = sanitizeRefCode(exec.refCode);
    await setDoc(doc(db, 'users', user.uid, 'executions', execId), execPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, execPath);
  }

  try {
    const orderRef = doc(db, 'users', user.uid, 'standingOrders', orderId);
    const snap = await getDoc(orderRef);
    if (!snap.exists()) {
      await setDoc(orderRef, buildStandingOrderPayload(user.uid, order, true));
    } else {
      const updatePayload: Record<string, unknown> = {
        nextDueAt: Math.max(1, Math.floor(order.nextDueAt || Date.now())),
        bic: String(order.bic || 'DEUTDEFFXXX').replace(/\s+/g, '').toUpperCase().slice(0, 16),
        updatedAt: serverTimestamp(),
      };
      if (typeof order.lastRunAt === 'number') updatePayload.lastRunAt = Math.floor(order.lastRunAt);
      if (order.lastValidationStatus) updatePayload.lastValidationStatus = order.lastValidationStatus;
      if (order.lastValidationNote) updatePayload.lastValidationNote = order.lastValidationNote.slice(0, 200);
      if (typeof order.executionCount === 'number') updatePayload.executionCount = Math.min(100000, Math.floor(order.executionCount));
      if (typeof order.retryCount === 'number') updatePayload.retryCount = Math.min(20, Math.floor(order.retryCount));
      if (typeof order.retryQueued === 'boolean') updatePayload.retryQueued = order.retryQueued;
      if (typeof order.lastError === 'string') updatePayload.lastError = order.lastError.slice(0, 240);
      if (typeof order.nextRetryAt === 'number') updatePayload.nextRetryAt = Math.floor(order.nextRetryAt);
      await updateDoc(orderRef, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, orderPath);
  }
}

export async function deleteStandingOrderDoc(
  user: User | null,
  orderId: string,
): Promise<void> {
  if (!isVerifiedUser(user)) return;
  const id = sanitizeId(orderId, 'sched');
  const path = `users/${user.uid}/standingOrders/${id}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'standingOrders', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function pushAuditEventDoc(
  user: User | null,
  ev: FraudGuardEvent,
): Promise<void> {
  if (!isVerifiedUser(user)) return;
  const id = sanitizeId(ev.id, 'fg');
  const path = `users/${user.uid}/auditEvents/${id}`;
  try {
    const payload: Record<string, unknown> = {
      ownerId: user.uid,
      timestamp: Math.max(1, Math.floor(ev.timestamp || Date.now())),
      ruleId: String(ev.ruleId || 'FG-000').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 24),
      severity: ev.severity,
      action: String(ev.action || 'Action').slice(0, 100),
      reason: String(ev.reason || 'Policy check').slice(0, 240),
      createdAt: serverTimestamp(),
    };
    if (ev.targetMasked) payload.targetMasked = ev.targetMasked.slice(0, 80);
    await setDoc(doc(db, 'users', user.uid, 'auditEvents', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function clearAuditEventsCloud(
  user: User | null,
  eventIds: ReadonlyArray<string>,
): Promise<void> {
  if (!isVerifiedUser(user)) return;
  for (const rawId of eventIds.slice(0, 40)) {
    const id = sanitizeId(rawId, 'fg');
    const path = `users/${user.uid}/auditEvents/${id}`;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'auditEvents', id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

export async function pushLocalSnapshotToCloud(
  user: User,
  state: PersistedState,
): Promise<void> {
  if (!isVerifiedUser(user)) return;
  await syncUserProfile(user);
  for (const tx of state.history.slice(0, 15)) {
    await upsertPayoutDoc(user, tx);
  }
  for (const order of state.scheduledPayments.slice(0, 12)) {
    await upsertStandingOrderDoc(user, order);
  }
  for (const ev of state.auditLog.slice(0, 20)) {
    await pushAuditEventDoc(user, ev);
  }
}
