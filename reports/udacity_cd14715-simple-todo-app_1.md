# 🔍 Code Review Report

**Pull request:** [udacity/cd14715-simple-todo-app #1](https://github.com/udacity/cd14715-simple-todo-app/pull/1)

## Summary

| Metric | Value |
|--------|-------|
| **Overall Score** | 57/100 |
| **Files Reviewed** | 1 |
| **Critical Issues** | 0 |
| **High Priority Tests** | 3 |
| **Refactoring Opportunities** | 2 |

## 🎯 Top Recommendations

1. ⚠️ **Testing** (high): Add a test suite for createUser covering the required-field guard, the invalid-email branch, and the success path (lowercased email, sanitized name, id format, createdAt). Add direct tests for sanitizeInput and isValidEmail. The file has no tests at all (0% coverage).
   - Files: `fixtures/clean-code.ts`

2. 📝 **Bug Risk** (medium): saveUser (line 86) has its db.query call commented out, so createUser returns a User that was never persisted. Execute the query, or make the stub throw. Once it is enabled, add tests with a mocked db that check the query parameters and that save errors propagate.
   - Files: `fixtures/clean-code.ts`

3. 📝 **Security** (medium): sanitizeInput HTML-escapes the name before storage (line 55). This corrupts stored data and causes double-escaping, and it does not escape '&'. Store the raw trimmed name and escape at output time. If you keep the helper, escape '&' first and add tests that pin its behavior.
   - Files: `fixtures/clean-code.ts`

4. 💡 **Input Validation** (low): createUser (line 46) only checks that fields are truthy. Whitespace-only names, non-string runtime values and unbounded lengths get through, and the email regex can backtrack on long input. Check types, trim, and cap lengths before validating, and test these edge cases.
   - Files: `fixtures/clean-code.ts`

5. 💡 **Security** (low): generateId (line 75) uses Math.random(), which is predictable and can collide. Switch to crypto.randomUUID() and enforce a primary-key constraint in the database.
   - Files: `fixtures/clean-code.ts`

6. 💡 **Refactoring** (low): Replace the chained replace calls in sanitizeInput with a lookup table and a single regex pass. Remove the comments in createUser that restate the code, and inline sanitizedName.
   - Files: `fixtures/clean-code.ts`

## 📁 File Details

### 📄 `fixtures/clean-code.ts`

**Quality Score:** 82/100 | **Coverage:** ~0% | **Test files:** none

#### Issues (4)

The file is mostly well structured. The types are explicit and the SQL is parameterized. The main problem is that saveUser never writes to the database, so createUser reports success without persisting the user. HTML-escaping the name before storage will also cause double-escaping and corrupt the stored data. None of these findings is critical or high, so none should block the merge on its own. The persistence stub should be resolved before this code is used for real.

1. **`fixtures/clean-code.ts:86`** · **medium** · bug-risk

   The only database call in saveUser is commented out, so createUser never persists anything. It still resolves with a User object, and the comments say the user is saved with a parameterized query. Callers would believe the user exists when no row was written, which means silent data loss. The query and params variables are also unused. The query itself is correctly parameterized. This looks like a stub, so I rated it medium. If it ships as written, it is a functional defect.

   **Fix:** Execute the query, or have the stub throw so it cannot be mistaken for a working implementation. For example: `await db.query(query, params);`. Also handle a unique-constraint violation on email and surface it as a clear error.

2. **`fixtures/clean-code.ts:55`** · **medium** · best-practice

   HTML escaping is applied to the name at input time, before storage, so the database holds `&lt;`, `&amp;`-style entities instead of the real name. If a client later escapes the value again, as React and most templating engines do, the name shows up double-escaped, for example `O&#039;Brien`. The escaping also does not cover other contexts such as attributes or URLs, and it does not escape `&`. As a result `&lt;` typed by a user is stored unchanged and later rendered as `<`. This gives a false sense of XSS protection while corrupting the data.

   **Fix:** Store the raw (trimmed) name and escape at output time with the rendering framework's auto-escaping. If a manual escape helper is needed, escape `&` first: `.replace(/&/g, '&amp;')`. Then apply it only where HTML is built.

3. **`fixtures/clean-code.ts:46`** · **low** · best-practice

   Validation only checks that the values are truthy. A whitespace-only name such as '   ' passes. There is no maximum length on email or name, so very large strings are accepted and stored, and they are also fed to the email regex. The regex allows `.` inside every `[^\s@]+` segment, so on very long inputs with many dots it can backtrack polynomially. The TypeScript types are erased at runtime, so a non-string value from a JSON request body would also get past the checks. It would then throw a TypeError at `toLowerCase()` or `.replace()` instead of a clean validation error.

   **Fix:** Check types, trim and cap lengths before the regex. For example: `if (typeof input.email !== 'string' || typeof input.name !== 'string') throw new Error('Invalid input'); const name = input.name.trim(); const email = input.email.trim(); if (!name || name.length > 100 || email.length > 254) throw new Error('Invalid input');`. A schema validator such as zod would also work.

4. **`fixtures/clean-code.ts:75`** · **low** · security

   IDs are built from `Date.now()` and `Math.random()`. `Math.random()` is not cryptographically secure, so these IDs are predictable and can be enumerated if they are exposed in URLs or used for authorization. Two users created in the same millisecond also have a small but nonzero chance of colliding. The risk is limited because the IDs are not shown to be used as secrets.

   **Fix:** Use a CSPRNG-based ID: `import { randomUUID } from 'node:crypto'; return `user_${randomUUID()}`;`. Back it with a database primary key constraint.

#### Test Gaps (8)

No test file exists in the repository on this branch. The root contains only README.md and fixtures/, and no package.json or tests/, test/ or __tests__/ directory was found. As a result, none of isValidEmail, sanitizeInput or createUser (including the private generateId and saveUser) is verified. The riskiest gaps are the createUser validation and sanitization branches. saveUser is also a stub, so persistence cannot be tested yet. The 0% figure is an estimate from reading the code. The suggested tests use Jest-style globals and assume the tests live in a sibling tests/ directory with the import path ../fixtures/clean-code. Adjust both to the project's test runner once one is chosen.

1. **createUser (line 43), success path** · **high** · function

   This is the core function and nothing exercises it. A regression could go unnoticed in the email lowercasing, the name sanitizing, the id format or the createdAt timestamp. The non-exported generateId (line 73) and saveUser (line 80) run only through this path. saveUser is currently a no-op because the db call is commented out, so no test can confirm persistence.

   **Suggested test:**

   ```ts
   import { createUser } from '../fixtures/clean-code';

   describe('createUser', () => {
     it('returns a user with lowercased email, sanitized name, generated id and timestamp', async () => {
       const before = Date.now();
       const user = await createUser({ email: 'Alice@Example.COM', name: '<b>"Al" O\'Neil</b>' });
       expect(user.email).toBe('alice@example.com');
       expect(user.name).toBe('&lt;b&gt;&quot;Al&quot; O&#039;Neil&lt;/b&gt;');
       expect(user.id).toMatch(/^user_\d+_[a-z0-9]{1,7}$/);
       expect(user.createdAt).toBeInstanceOf(Date);
       expect(user.createdAt.getTime()).toBeGreaterThanOrEqual(before);
     });

     it('generates distinct ids for consecutive users', async () => {
       const ids = await Promise.all(Array.from({ length: 50 }, () => createUser({ email: 'a@b.co', name: 'A' })));
       expect(new Set(ids.map((u) => u.id)).size).toBe(50);
     });
   });
   ```

2. **createUser (line 45), required-field check** · **high** · branch

   The early-return guard for missing email or name is untested. If the check were weakened, for example to `&&`, users with a missing field would be created. Both fields need separate cases because the condition uses `||`.

   **Suggested test:**

   ```ts
   it.each([
     ['empty email', { email: '', name: 'Bob' }],
     ['empty name', { email: 'bob@example.com', name: '' }],
     ['both empty', { email: '', name: '' }],
     ['missing email at runtime', { name: 'Bob' } as any],
     ['null name at runtime', { email: 'bob@example.com', name: null } as any],
   ])('rejects %s', async (_label, input) => {
     await expect(createUser(input)).rejects.toThrow('Email and name are required');
   });
   ```

3. **createUser (line 49), invalid email branch** · **high** · branch

   The email-format rejection path and its error message are untested. A regression here would let malformed addresses be stored. The test also checks that the error differs from the required-field error, so the two branches stay distinct.

   **Suggested test:**

   ```ts
   it.each(['not-an-email', 'a@b', 'a b@c.com', '@example.com', 'user@.com '])(
     'rejects invalid email %p with a format error',
     async (email) => {
       await expect(createUser({ email, name: 'Bob' })).rejects.toThrow('Invalid email format');
     }
   );
   ```

4. **isValidEmail (line 25)** · **medium** · function

   This exported function has no direct tests. The regex could be loosened or tightened without anyone noticing. It could start accepting whitespace or a missing TLD, or start rejecting valid plus-addressing.

   **Suggested test:**

   ```ts
   describe('isValidEmail', () => {
     it.each(['a@b.co', 'first.last+tag@sub.example.com', 'UPPER@EXAMPLE.COM'])('accepts %s', (e) => {
       expect(isValidEmail(e)).toBe(true);
     });
     it.each(['', 'plain', 'a@b', 'a@@b.com', 'a @b.com', 'a@b .com', 'a@b.', '@b.com'])('rejects %p', (e) => {
       expect(isValidEmail(e)).toBe(false);
     });
   });
   ```

5. **sanitizeInput (line 33)** · **medium** · function

   This exported XSS-escaping helper has no direct tests. If one of the four replacements were removed or reordered, an unescaped quote or angle bracket could reach HTML output. The function does not escape `&`, so `&lt;` input passes through unchanged. A test should pin that behavior so any change is deliberate.

   **Suggested test:**

   ```ts
   describe('sanitizeInput', () => {
     it.each([
       ['<script>', '&lt;script&gt;'],
       ['"x"', '&quot;x&quot;'],
       ["it's", 'it&#039;s'],
       ['<a href="x" onclick=\'y\'>', '&lt;a href=&quot;x&quot; onclick=&#039;y&#039;&gt;'],
       ['', ''],
       ['plain text 123', 'plain text 123'],
     ])('escapes %p', (input, expected) => {
       expect(sanitizeInput(input)).toBe(expected);
     });
     it('does not escape ampersands (documents current behavior)', () => {
       expect(sanitizeInput('a & b &lt;')).toBe('a & b &lt;');
     });
   });
   ```

6. **createUser (line 45), whitespace-only name and surrounding whitespace** · **medium** · edge-case

   The required check is a truthiness test, so a name of only spaces passes. An email with padding whitespace is rejected by the regex. Without tests, the intended behavior is undefined and may change by accident.

   **Suggested test:**

   ```ts
   it('accepts a whitespace-only name today (truthy string) and rejects a padded email', async () => {
     const user = await createUser({ email: 'a@b.co', name: '   ' });
     expect(user.name).toBe('   ');
     await expect(createUser({ email: ' a@b.co', name: 'A' })).rejects.toThrow('Invalid email format');
   });
   ```

7. **createUser (line 54), non-string input at runtime** · **medium** · edge-case

   TypeScript types are erased at runtime. A truthy non-string name, such as a number from parsed JSON, passes the required check and then throws an unhelpful TypeError in sanitizeInput. A non-string email throws in the regex step or at toLowerCase. Tests should fix the intended error behavior, which is probably a validation error.

   **Suggested test:**

   ```ts
   it('does not silently create a user when name is not a string', async () => {
     await expect(createUser({ email: 'a@b.co', name: 123 as unknown as string })).rejects.toThrow();
   });
   ```

8. **saveUser (line 80)** · **low** · function

   The persistence call is commented out, so saveUser does nothing and no test can verify that data is stored. If the db call is enabled later, the tests need a mocked db to check the parameterized query and the error propagation from `await saveUser`. Until then, a rejected save would not fail createUser.

   **Suggested test:**

   ```ts
   // Once db.query is enabled and the db module is mocked:
   // jest.mock('./db');
   // it('propagates database failures from createUser', async () => {
   //   (db.query as jest.Mock).mockRejectedValueOnce(new Error('db down'));
   //   await expect(createUser({ email: 'a@b.co', name: 'A' })).rejects.toThrow('db down');
   //   expect(db.query).not.toHaveBeenCalledWith(expect.stringContaining('a@b.co'), expect.anything());
   // });
   // Today, assert that the call resolves without side effects:
   it('resolves while persistence is stubbed', async () => {
     await expect(createUser({ email: 'a@b.co', name: 'A' })).resolves.toMatchObject({ email: 'a@b.co' });
   });
   ```

#### Refactoring Opportunities (2)

The file is small and well structured. It has typed inputs and outputs, single-purpose helpers, and validation, sanitization and persistence kept separate. The most useful refactor is replacing the chained replace calls in sanitizeInput with a lookup table. The other change is trimming comments that restate the code, and both are low impact.

1. **sanitizeInput (lines 33-39)** · pattern-improvement · low impact

   Four chained replace calls each repeat the same step. A lookup table of escapes with one regex pass keeps the character-to-entity mapping in one place. Output is identical, because none of the replacement strings contain a character that is matched, so the order of the chained calls never mattered.

   **Before:**

   ```ts
   export function sanitizeInput(input: string): string {
     return input
       .replace(/</g, '&lt;')
       .replace(/>/g, '&gt;')
       .replace(/"/g, '&quot;')
       .replace(/'/g, '&#039;');
   }
   ```

   **After:**

   ```ts
   const HTML_ESCAPES: Readonly<Record<string, string>> = {
     '<': '&lt;',
     '>': '&gt;',
     '"': '&quot;',
     "'": '&#039;',
   };

   export function sanitizeInput(input: string): string {
     return input.replace(/[<>"']/g, (char) => HTML_ESCAPES[char]);
   }
   ```

   **Benefits:** Adding or removing an escaped character means editing one table entry instead of adding a chained call. The function does one pass over the string instead of four.

2. **createUser (lines 43-68)** · simplify · low impact

   Several comments only restate the next line ("Validate input", "Sanitize input", "Create user object", "Save to database"). The `sanitizedName` variable is used once, right after it is assigned. Dropping both makes the function read directly. Keep the comments that explain why, such as the parameterized query note in saveUser.

   **Before:**

   ```ts
     // Validate input
     if (!input.email || !input.name) {
       throw new Error('Email and name are required');
     }

     if (!isValidEmail(input.email)) {
       throw new Error('Invalid email format');
     }

     // Sanitize input
     const sanitizedName = sanitizeInput(input.name);

     // Create user object
     const user: User = {
       id: generateId(),
       email: input.email.toLowerCase(),
       name: sanitizedName,
       createdAt: new Date()
     };

     // Save to database (using parameterized query)
     await saveUser(user);

     return user;
   ```

   **After:**

   ```ts
     if (!input.email || !input.name) {
       throw new Error('Email and name are required');
     }

     if (!isValidEmail(input.email)) {
       throw new Error('Invalid email format');
     }

     const user: User = {
       id: generateId(),
       email: input.email.toLowerCase(),
       name: sanitizeInput(input.name),
       createdAt: new Date(),
     };

     await saveUser(user);

     return user;
   ```

   **Benefits:** The function is about six lines shorter, and nothing that explains intent is lost. The code is the only description of what each step does, so comments and code can't drift apart.

---

*Generated at 2026-12-26T09:04:18.445Z • Duration: 2m 7s*
