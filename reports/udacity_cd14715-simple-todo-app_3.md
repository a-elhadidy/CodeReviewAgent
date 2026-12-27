# 🔍 Code Review Report

**Pull request:** [udacity/cd14715-simple-todo-app #3](https://github.com/udacity/cd14715-simple-todo-app/pull/3)

## Summary

| Metric | Value |
|--------|-------|
| **Overall Score** | 2/100 |
| **Files Reviewed** | 1 |
| **Critical Issues** | 1 |
| **High Priority Tests** | 8 |
| **Refactoring Opportunities** | 3 |

## 🎯 Top Recommendations

1. 🚨 **Security** (critical): chargeCard only inserts a 'completed' row into the local payments table and never contacts a payment provider, so any 16-character card gets a free one-year subscription from processPremiumPayment. Integrate a real gateway, record the provider transaction id, and only upgrade on confirmed success. Add tests for the failed-charge and happy paths.
   - Files: `src/premium.ts`

2. ⚠️ **Security** (high): PaymentDetails passes the raw card number and CVV through server code, bringing the service into full PCI DSS scope. Tokenize on the client and accept only a payment token in processPremiumPayment. Also stop logging the full error object in chargeCard.
   - Files: `src/premium.ts`

3. ⚠️ **Bug Risk** (high): An unknown tier at runtime makes calculateSubscriptionPrice return NaN, which bypasses the 'Insufficient payment amount' check, and upgradeUserSubscription then grants enterprise features. Validate the tier at runtime, charge only the server-computed price, and ignore client-supplied payment.amount. Add tests for the pricing and tier-to-feature mapping.
   - Files: `src/premium.ts`

4. ⚠️ **Bug Risk** (high): The charge and the upgradeUserSubscription call are not atomic or idempotent. A failed upgrade leaves a customer charged without a subscription, and a retry double-charges. Use a pending payment row with an idempotency key and user_id, and finalize the payment and subscription in one transaction. Add a test pinning the failure behaviour.
   - Files: `src/premium.ts`

5. ⚠️ **Testing** (high): src/premium.ts has no tests (0% estimated). Add src/premium.test.ts covering validatePaymentDetails, hasFeatureAccess (which gates paid features), the pricing logic and upgradeUserSubscription, as in the suggested tests.
   - Files: `src/premium.ts`

6. 📝 **Bug Risk** (medium): Card validation checks only string length, with no numeric or Luhn check. The expiry check in validatePaymentDetails also rejects a card from the first day of its expiry month. Money is computed as unrounded floating-point dollars in calculateSubscriptionPrice. Use integer cents, validate digits and type, and compare against the start of the following month in UTC.
   - Files: `src/premium.ts`

7. 📝 **Refactoring** (medium): Move price and features into one typed PLANS table keyed by a PaidTier type. Make hasFeatureAccess reuse getUserSubscription so the query and parsing live in one place. Do this together with the tier validation fix.
   - Files: `src/premium.ts`

## 📁 File Details

### 📄 `src/premium.ts`

**Quality Score:** 3/100 | **Coverage:** ~0% | **Test files:** none

#### Issues (10)

The file cannot ship as written. chargeCard never contacts a payment provider and marks every payment completed, so anyone can get a paid subscription for free. A runtime-unvalidated tier bypasses the price check and grants enterprise features. The charge and the upgrade are not atomic or idempotent, and raw card data and CVV pass through application code. Block the merge until a real provider and tokenization are integrated and the pricing and transaction logic is fixed.

1. **`src/premium.ts:121`** · **critical** · security

   chargeCard never calls a payment provider. It inserts a row into the local payments table with status 'completed' and returns true whenever that insert succeeds. processPremiumPayment then grants a one-year subscription. Any card number of the right length, such as 16 zeros, gets a paid tier for free. A comment calls this a simulation, but as written the code records a charge that never happened.

   **Fix:** Call a real provider (Stripe, Braintree or similar) and only treat the payment as successful when the provider confirms it. Record the provider's transaction id. For example: const charge = await gateway.charges.create({ amount: amountCents, currency: 'usd', source: token, idempotencyKey }); if (charge.status !== 'succeeded') return false; await db.query('INSERT INTO payments (user_id, provider_ref, amount_cents, status) VALUES ($1,$2,$3,$4)', [userId, charge.id, amountCents, 'completed']);

2. **`src/premium.ts:17`** · **high** · security

   PaymentDetails carries the full card number and CVV through application code. This puts the service in full PCI DSS scope. The raw values sit in memory and in any request logging, error reporting or APM that captures arguments. Nothing in this file persists the CVV, but the design invites it.

   **Fix:** Tokenize on the client with the provider's SDK (for example Stripe Elements). Accept only a token or payment-method id on the server: export interface PaymentDetails { paymentToken: string; } Remove cardNumber, cvv and expiryDate from the server API.

3. **`src/premium.ts:101`** · **high** · bug-risk

   The tier type is only a compile-time check. If the value at runtime comes from a request, an unknown tier such as 'bogus' makes PRICING[tier] undefined, so calculateSubscriptionPrice returns NaN. At line 40, 'payment.amount &lt; NaN' is false, so the 'insufficient payment' check passes. upgradeUserSubscription (lines 134-136) then treats every tier other than 'premium' as enterprise and grants all features. The client-supplied payment.amount is also unused for the actual charge, so the check at line 40 does little. A non-numeric amount makes that comparison pass as well.

   **Fix:** Validate the tier at runtime and fail on anything unknown: const PRICING = { premium: 999, enterprise: 4999 } as const; if (!Object.hasOwn(PRICING, tier)) throw new Error('Unknown tier'); Make upgradeUserSubscription use a Record&lt;Tier, string[]> lookup. Remove payment.amount from the client input and charge only the server-computed price.

4. **`src/premium.ts:52`** · **high** · bug-risk

   The charge (line 45) and the subscription upgrade (line 52) are separate steps with no transaction, compensation or idempotency key. If the upgrade throws after a successful charge, the customer has paid and has no subscription, and the function throws without refunding or recording the failure. A client retry after a timeout charges the customer again. The payments row also has no user_id or reference, so the charge cannot be reconciled with a user.

   **Fix:** Create a pending payment row first, keyed by an idempotency key and including user_id. Charge with that key. Then mark the payment completed and upsert the subscription in one DB transaction. If the upgrade fails, refund or queue a retry job. Handle repeated requests with the same key by returning the previous result.

5. **`src/premium.ts:108`** · **medium** · bug-risk

   Money is computed with floating-point dollars and never rounded. For premium, 9.99 + 9.99*0.08 + 9.99*0.029 gives about 11.07891, which is not a whole number of cents. The value is passed to chargeCard and stored in the payments table with fractions of a cent and binary floating-point error. Gateways need integer minor units, and totals will not reconcile.

   **Fix:** Use integer cents: const PRICING_CENTS = { premium: 999, enterprise: 4999 } as const; const tax = Math.round(base * 0.08); const fee = Math.round(base * 0.029); return base + tax + fee; Store amount_cents as an integer column.

6. **`src/premium.ts:65`** · **medium** · bug-risk

   Card validation checks only string length. It does not check that the card number or CVV is numeric, and it does no Luhn check. Values like 'abcdefghijklmnop' pass. Spaces or dashes in a real card number are rejected, and the CVV check at line 70 has the same problem. cardNumber, cvv and expiryDate are also assumed to be strings. If one is missing or not a string at runtime, this throws a TypeError instead of returning a validation error.

   **Fix:** Check types and digits and run a Luhn check, for example: if (typeof cardNumber !== 'string' || !/^\d{13,19}$/.test(cardNumber) || !luhn(cardNumber)) return false; if (!/^\d{3,4}$/.test(cvv)) return false; Better still, delegate validation to the payment provider's tokenization.

7. **`src/premium.ts:82`** · **medium** · bug-risk

   The expiry date is built as the first day of the expiry month in local time. A card that expires 12/26 is valid through the end of December 2026 but is rejected from 1 December 2026. The comparison also depends on the server time zone. parseInt is called without a radix and without checking for NaN, although the regex makes NaN unlikely here.

   **Fix:** Compare against the start of the month after expiry, in UTC: const expiry = new Date(Date.UTC(2000 + Number(year), Number(month), 1)); if (expiry &lt;= new Date()) return false;

8. **`src/premium.ts:139`** · **low** · bug-risk

   Every purchase sets valid_until to now plus one year and overwrites tier and features through the upsert. A user who renews early loses the remaining time. A user who pays for 'premium' while on enterprise is silently downgraded. setFullYear also moves 29 Feb to 1 March.

   **Fix:** Read the existing subscription. When it is still active and the same tier, extend from the current valid_until. Decide explicitly how upgrades and downgrades work, and do this inside the same transaction as the payment.

9. **`src/premium.ts:167`** · **low** · best-practice

   Database rows are untyped. JSON.parse(subscription.features) throws if the driver already returns jsonb as an array (it would then be given a non-string) or if the data is malformed. In hasFeatureAccess, that makes the access check throw instead of returning false. The same pattern appears at line 188. row.tier is also returned as Subscription['tier'] without validation.

   **Fix:** Define a row type and parse defensively: const raw = subscription.features; const features: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw; if (!Array.isArray(features)) return false; Wrap the parse in try/catch so failures deny access, and validate tier against the allowed values.

10. **`src/premium.ts:124`** · **low** · bug-risk

   Any database error is logged with the full error object and reported as 'return false', which the caller treats as a declined card. An infrastructure failure is therefore indistinguishable from a decline, and the full error object may contain query details.

   **Fix:** Log only a safe message and an error code, for example console.error('Payment record failed', { code: (error as { code?: string }).code }). Rethrow infrastructure errors and return false only for a real decline from the provider.

#### Test Gaps (9)

No test exercises src/premium.ts. The only test file in the repo, src/todo.test.ts, imports only ./todo. All payment validation, pricing, charging, subscription upgrade and feature-access logic is unverified. The riskiest gaps are the payment flow (charge failure must not upgrade) and hasFeatureAccess (it gates paid features). One suggested test, the card-expires-this-month case, should fail today because the code rejects such cards after the first day of the month. The 0% figure is an estimate from reading the code, not a measured coverage run.

1. **processPremiumPayment / validatePaymentDetails (lines 22-86)** · **critical** · function

   No test checks that bad card data is rejected before any charge. A regression in the length checks, the expiry regex or the expiry comparison could let malformed or expired cards through to chargeCard, or reject valid ones. Setup shared by all tests below: put the imports, jest.mock, the card fixture and beforeEach once at the top of src/premium.test.ts.

   **Suggested test:**

   ```ts
   import { processPremiumPayment, hasFeatureAccess, getUserSubscription, PaymentDetails } from './premium';
   import { db } from './database';
   jest.mock('./database', () => ({ db: { query: jest.fn() } }));
   const query = jest.mocked(db.query);
   const card: PaymentDetails = { cardNumber: '4111111111111111', expiryDate: '12/99', cvv: '123', amount: 100 };
   beforeEach(() => { jest.resetAllMocks(); });

   it.each<[string, Partial<PaymentDetails>]>([
     ['15-digit card', { cardNumber: '411111111111111' }],
     ['17-digit card', { cardNumber: '41111111111111111' }],
     ['2-digit cvv', { cvv: '12' }],
     ['5-digit cvv', { cvv: '12345' }],
     ['month 13', { expiryDate: '13/30' }],
     ['month 00', { expiryDate: '00/30' }],
     ['4-digit year', { expiryDate: '12/2030' }],
     ['expired card', { expiryDate: '01/20' }],
   ])('rejects %s before touching the database', async (_name, override) => {
     await expect(processPremiumPayment('u1', { ...card, ...override }, 'premium')).rejects.toThrow('Invalid payment details');
     expect(query).not.toHaveBeenCalled();
   });

   it.each(['123', '1234'])('accepts a %s-character cvv', async (cvv) => {
     query.mockResolvedValue([]);
     await expect(processPremiumPayment('u1', { ...card, cvv }, 'premium')).resolves.toBe(true);
   });
   ```

2. **processPremiumPayment (lines 38-52)** · **critical** · branch

   The happy path and the failed-charge path are both untested. If the `!paymentSuccessful` early return were dropped, users would get a paid subscription after a failed charge. If the order of the charge and the upgrade changed, the same thing would happen.

   **Suggested test:**

   ```ts
   it('records the payment, then upgrades the subscription', async () => {
     query.mockResolvedValue([]);
     await expect(processPremiumPayment('u1', card, 'premium')).resolves.toBe(true);
     expect(query).toHaveBeenCalledTimes(2);
     expect(query.mock.calls[0][0]).toContain('INSERT INTO payments');
     expect(query.mock.calls[1][0]).toContain('INSERT INTO subscriptions');
   });

   it('returns false and does not upgrade when the charge fails', async () => {
     jest.spyOn(console, 'error').mockImplementation(() => {});
     query.mockRejectedValueOnce(new Error('gateway down'));
     await expect(processPremiumPayment('u1', card, 'premium')).resolves.toBe(false);
     expect(query).toHaveBeenCalledTimes(1);
     expect(query.mock.calls.some(c => String(c[0]).includes('subscriptions'))).toBe(false);
   });
   ```

3. **calculateSubscriptionPrice (lines 92-106), reached via processPremiumPayment line 33** · **critical** · function

   Pricing includes 8% tax and a 2.9% fee, so premium costs 11.17881 and enterprise 55.93881. Nothing checks the amounts, the underpayment branch, or the tier-to-price mapping. A swapped tier, a changed rate, or a `<` turned into `<=` would go unnoticed. The unrounded float is also the value passed to the DB as the charged amount.

   **Suggested test:**

   ```ts
   it.each([
     ['premium', 11.17, false],
     ['premium', 11.18, true],
     ['enterprise', 11.18, false],
     ['enterprise', 55.93, false],
     ['enterprise', 55.94, true],
   ] as const)('%s with amount %d -> accepted=%s', async (tier, amount, ok) => {
     query.mockResolvedValue([]);
     const p = processPremiumPayment('u1', { ...card, amount }, tier);
     if (ok) await expect(p).resolves.toBe(true);
     else await expect(p).rejects.toThrow('Insufficient payment amount');
   });

   it('charges the computed price including tax and fee', async () => {
     query.mockResolvedValue([]);
     await processPremiumPayment('u1', card, 'premium');
     expect(query.mock.calls[0][1]![1]).toBeCloseTo(11.17881, 5);
   });
   ```

4. **hasFeatureAccess (line 160)** · **critical** · function

   This function gates paid features and has four outcomes: no subscription, expired, feature missing, and feature present. None are asserted. A bug in the expiry comparison or the `includes` check would grant paid features for free or lock paying users out.

   **Suggested test:**

   ```ts
   const row = (valid_until: string, features: string[]) => [{ valid_until, features: JSON.stringify(features) }];

   it('returns false when the user has no subscription', async () => {
     query.mockResolvedValueOnce([]);
     await expect(hasFeatureAccess('u1', 'api_access')).resolves.toBe(false);
     expect(query.mock.calls[0][1]).toEqual(['u1']);
   });

   it('returns false when the subscription has expired', async () => {
     query.mockResolvedValueOnce(row('2020-01-01T00:00:00Z', ['api_access']));
     await expect(hasFeatureAccess('u1', 'api_access')).resolves.toBe(false);
   });

   it('returns false for a feature not in the plan', async () => {
     query.mockResolvedValueOnce(row('2099-01-01T00:00:00Z', ['custom_themes']));
     await expect(hasFeatureAccess('u1', 'api_access')).resolves.toBe(false);
   });

   it('returns true for an active subscription that includes the feature', async () => {
     query.mockResolvedValueOnce(row('2099-01-01T00:00:00Z', ['api_access']));
     await expect(hasFeatureAccess('u1', 'api_access')).resolves.toBe(true);
   });
   ```

5. **processPremiumPayment -> upgradeUserSubscription (lines 48-49, 124-139)** · **high** · edge-case

   If the subscription upsert fails after a successful charge, the error propagates and the customer has paid without being upgraded. No test documents or pins this behaviour. A later fix such as a refund, a retry or a transaction needs a test to anchor it.

   **Suggested test:**

   ```ts
   it('rejects, with the payment already recorded, when the upgrade write fails', async () => {
     query.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('db error'));
     await expect(processPremiumPayment('u1', card, 'premium')).rejects.toThrow('db error');
     expect(query.mock.calls[0][0]).toContain('INSERT INTO payments');
   });
   ```

6. **validatePaymentDetails expiry check (lines 77-81)** · **high** · edge-case

   The expiry is built as the first day of the expiry month and compared with now. A card that expires this month is therefore rejected from day 2 of that month, although cards are valid through the end of the month. Without boundary tests with a frozen clock this bug stays hidden. The test for the current month will fail until the code is fixed.

   **Suggested test:**

   ```ts
   describe('expiry boundary', () => {
     beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date(2025, 5, 15)); query.mockResolvedValue([]); });
     afterEach(() => { jest.useRealTimers(); });

     it('accepts a card expiring this month (valid through month end)', async () => {
       await expect(processPremiumPayment('u1', { ...card, expiryDate: '06/25' }, 'premium')).resolves.toBe(true);
     });
     it('rejects a card that expired last month', async () => {
       await expect(processPremiumPayment('u1', { ...card, expiryDate: '05/25' }, 'premium')).rejects.toThrow('Invalid payment details');
     });
     it('accepts a card expiring next month', async () => {
       await expect(processPremiumPayment('u1', { ...card, expiryDate: '07/25' }, 'premium')).resolves.toBe(true);
     });
   });
   ```

7. **chargeCard (lines 112-122)** · **high** · function

   The code is meant to persist only the last four card digits and a status. Nothing prevents a regression that stores the full PAN or the CVV. The SQL parameter order is also unchecked. A non-numeric 16-character card number currently passes validation, so a test can pin the intended behaviour.

   **Suggested test:**

   ```ts
   it('persists only last four digits, amount and status; never the cvv or full number', async () => {
     query.mockResolvedValue([]);
     await processPremiumPayment('u1', { ...card, cvv: '987' }, 'premium');
     const [sql, params] = query.mock.calls[0];
     expect(sql).toContain('INSERT INTO payments');
     expect(params![0]).toBe('1111');
     expect(params![2]).toBe('completed');
     const serialized = JSON.stringify(query.mock.calls);
     expect(serialized).not.toContain(card.cardNumber);
     expect(serialized).not.toContain('987');
   });

   it('rejects a 16-character non-numeric card number', async () => {
     await expect(processPremiumPayment('u1', { ...card, cardNumber: 'abcdabcdabcdabcd' }, 'premium')).rejects.toThrow('Invalid payment details');
   });
   ```

8. **upgradeUserSubscription (line 128)** · **high** · function

   The tier-to-features mapping, the one-year expiry and the upsert parameters are all unverified. Enterprise users could silently lose api_access and team_collaboration, premium users could receive enterprise features, or validUntil could be wrong. Feb 29 is a realistic edge case, because setFullYear rolls it to Mar 1.

   **Suggested test:**

   ```ts
   describe('upgradeUserSubscription via processPremiumPayment', () => {
     beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date(2025, 2, 10)); query.mockResolvedValue([]); });
     afterEach(() => { jest.useRealTimers(); });

     it('grants premium features for one year', async () => {
       await processPremiumPayment('u1', card, 'premium');
       const [sql, p] = query.mock.calls[1];
       expect(sql).toContain('ON CONFLICT (user_id) DO UPDATE');
       expect(p![0]).toBe('u1');
       expect(p![1]).toBe('premium');
       expect((p![2] as Date).getFullYear()).toBe(2026);
       expect(JSON.parse(p![3] as string)).toEqual(['unlimited_todos', 'priority_support', 'custom_themes']);
     });

     it('grants enterprise-only features for enterprise', async () => {
       await processPremiumPayment('u1', { ...card, amount: 100 }, 'enterprise');
       expect(JSON.parse(query.mock.calls[1][1]![3] as string)).toEqual(
         expect.arrayContaining(['api_access', 'team_collaboration']));
     });
   });
   ```

9. **getUserSubscription (line 181) and malformed feature JSON in hasFeatureAccess (line 175)** · **medium** · function

   The null branch and the snake_case to camelCase mapping (including Date conversion and JSON parsing) are untested. A corrupted features column makes JSON.parse throw. hasFeatureAccess then throws instead of denying access. Tests should pin that behaviour.

   **Suggested test:**

   ```ts
   it('returns null when the user has no subscription', async () => {
     query.mockResolvedValueOnce([]);
     await expect(getUserSubscription('u1')).resolves.toBeNull();
     expect(query.mock.calls[0][1]).toEqual(['u1']);
   });

   it('maps a row to a Subscription', async () => {
     query.mockResolvedValueOnce([{ user_id: 'u1', tier: 'premium', valid_until: '2030-01-01T00:00:00.000Z', features: '["custom_themes"]' }]);
     await expect(getUserSubscription('u1')).resolves.toEqual({
       userId: 'u1', tier: 'premium', validUntil: new Date('2030-01-01T00:00:00.000Z'), features: ['custom_themes'],
     });
   });

   it('throws on a corrupted features column', async () => {
     query.mockResolvedValueOnce([{ user_id: 'u1', tier: 'premium', valid_until: '2030-01-01', features: 'not-json' }]);
     await expect(getUserSubscription('u1')).rejects.toThrow(SyntaxError);
   });
   ```

#### Refactoring Opportunities (3)

premium.ts is a small, flat module of single-purpose functions, with processPremiumPayment as the orchestrator. The most useful refactoring is a typed per-tier plan table, with a named PaidTier type, that holds price and features together. It removes the repeated tier union and the duplicated feature list. The next best step is having hasFeatureAccess reuse getUserSubscription, so the subscription query and row parsing live in one place.

1. **calculateSubscriptionPrice (lines 95-109) and upgradeUserSubscription (lines 133-136)** · pattern-improvement · medium impact

   Each paid tier's data is split across two functions. Price sits in a PRICING object inside calculateSubscriptionPrice. The feature list sits in a ternary inside upgradeUserSubscription, and the Enterprise list repeats all three Premium features. Put both in one module-level plan table keyed by tier and typed as Record&lt;PaidTier, ...>. The pricing constants also move out of the function. The tier union 'premium' | 'enterprise' is written out three times, so give it one name, PaidTier. Subscription.tier can then use 'free' | PaidTier.

   **Before:**

   ```ts
   function calculateSubscriptionPrice(tier: 'premium' | 'enterprise'): number {
     const PRICING = {
       premium: 9.99,
       enterprise: 49.99
     };

     const basePrice = PRICING[tier];
     const TAX_RATE = 0.08;
     const PROCESSING_FEE = 0.029;
     // ...
   }

   async function upgradeUserSubscription(userId: string, tier: 'premium' | 'enterprise'): Promise<void> {
     const features = tier === 'premium'
       ? ['unlimited_todos', 'priority_support', 'custom_themes']
       : ['unlimited_todos', 'priority_support', 'custom_themes', 'api_access', 'team_collaboration'];
     // ...
   }
   ```

   **After:**

   ```ts
   export type PaidTier = 'premium' | 'enterprise';

   interface PlanConfig {
     price: number;
     features: readonly string[];
   }

   const PREMIUM_FEATURES = ['unlimited_todos', 'priority_support', 'custom_themes'] as const;

   const PLANS: Record<PaidTier, PlanConfig> = {
     premium: { price: 9.99, features: PREMIUM_FEATURES },
     enterprise: {
       price: 49.99,
       features: [...PREMIUM_FEATURES, 'api_access', 'team_collaboration']
     }
   };

   const TAX_RATE = 0.08;
   const PROCESSING_FEE = 0.029;

   function calculateSubscriptionPrice(tier: PaidTier): number {
     const basePrice = PLANS[tier].price;
     const tax = basePrice * TAX_RATE;
     const fee = basePrice * PROCESSING_FEE;

     return basePrice + tax + fee;
   }

   async function upgradeUserSubscription(userId: string, tier: PaidTier): Promise<void> {
     const features = PLANS[tier].features;
     // ... rest unchanged
   }
   ```

   **Benefits:** Adding or changing a tier means editing one entry, and the compiler flags a tier with no entry. The Enterprise feature list no longer repeats the Premium one. Price and features can no longer drift apart. The named PaidTier type replaces the three inline unions in processPremiumPayment, calculateSubscriptionPrice and upgradeUserSubscription.

2. **hasFeatureAccess (lines 150-169) and getUserSubscription (lines 175-190)** · simplify · medium impact

   Both functions query the subscriptions table by user_id, return early on an empty result, and convert valid_until to a Date and features with JSON.parse. hasFeatureAccess can call getUserSubscription instead of repeating that query and parsing. The result is the same: false when there is no row, false when the subscription has expired, otherwise whether the feature is in the list. The only difference is that the query selects all columns instead of two.

   **Before:**

   ```ts
   export async function hasFeatureAccess(userId: string, feature: string): Promise<boolean> {
     const query = 'SELECT features, valid_until FROM subscriptions WHERE user_id = $1';
     const rows = await db.query(query, [userId]);

     if (rows.length === 0) {
       return false;
     }

     const subscription = rows[0];
     const validUntil = new Date(subscription.valid_until);

     // Check if subscription is still valid
     if (validUntil < new Date()) {
       return false;
     }

     // Check if feature is included
     const features = JSON.parse(subscription.features);
     return features.includes(feature);
   }
   ```

   **After:**

   ```ts
   export async function hasFeatureAccess(userId: string, feature: string): Promise<boolean> {
     const subscription = await getUserSubscription(userId);

     if (!subscription || subscription.validUntil < new Date()) {
       return false;
     }

     return subscription.features.includes(feature);
   }
   ```

   **Benefits:** The subscriptions query and the row parsing (valid_until to Date, features through JSON.parse) now live only in getUserSubscription. A future change to the storage format, such as a different features encoding, is made once. hasFeatureAccess shrinks from about 20 lines to 6.

3. **validatePaymentDetails (lines 61-89)** · extract-function · low impact

   The function is a chain of guard clauses that each return false, with an inline date calculation at the end. Pull the expiry check into isCardExpired and name the format rule. The checks then read as one boolean expression, still evaluated in the same order and short-circuiting the same way. This means the regex runs before expiryDate is split.

   **Before:**

   ```ts
   function validatePaymentDetails(payment: PaymentDetails): boolean {
     const { cardNumber, expiryDate, cvv } = payment;

     // Check card number length
     if (cardNumber.length !== 16) {
       return false;
     }

     // Check CVV length
     if (cvv.length !== 3 && cvv.length !== 4) {
       return false;
     }

     // Validate expiry date format (MM/YY)
     const expiryRegex = /^(0[1-9]|1[0-2])\/\d{2}$/;
     if (!expiryRegex.test(expiryDate)) {
       return false;
     }

     // Check if card is expired
     const [month, year] = expiryDate.split('/');
     const expiryDateObj = new Date(2000 + parseInt(year), parseInt(month) - 1);

     if (expiryDateObj < new Date()) {
       return false;
     }

     return true;
   }
   ```

   **After:**

   ```ts
   const CARD_NUMBER_LENGTH = 16;
   const CVV_LENGTHS = [3, 4];
   const EXPIRY_FORMAT = /^(0[1-9]|1[0-2])\/\d{2}$/; // MM/YY

   function isCardExpired(expiryDate: string): boolean {
     const [month, year] = expiryDate.split('/');
     const expiryDateObj = new Date(2000 + parseInt(year), parseInt(month) - 1);
     return expiryDateObj < new Date();
   }

   function validatePaymentDetails({ cardNumber, expiryDate, cvv }: PaymentDetails): boolean {
     return (
       cardNumber.length === CARD_NUMBER_LENGTH &&
       CVV_LENGTHS.includes(cvv.length) &&
       EXPIRY_FORMAT.test(expiryDate) &&
       !isCardExpired(expiryDate)
     );
   }
   ```

   **Benefits:** The four rules are visible at a glance, and the magic numbers 16, 3 and 4 get names. The regex is compiled once at module load instead of on every call. isCardExpired can be read and unit-tested on its own.

---

*Generated at 2026-12-26T09:04:18.445Z • Duration: 2m 15s*
