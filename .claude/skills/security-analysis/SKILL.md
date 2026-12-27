---
name: security-analysis
description: Reviews code for security vulnerabilities based on the OWASP Top 10, including injection, access control, sensitive data handling and payment logic. Use when reviewing any code that handles user input, authentication, data access or payments.
---

# Security Analysis

Security review checklist for application code. Trace untrusted input from where it enters to where it is used.

## Injection
- SQL built with concatenation or template literals. Values belong in placeholders. Identifiers such as column names and sort order need an allowlist.
- Unescaped `%` and `_` in `LIKE` patterns: not injection, but it allows overly broad or slow matches
- Shell commands, `eval`, `new Function`, or dynamic `RegExp` built from input (also ReDoS)

```typescript
// Bad
db.query(`SELECT * FROM items WHERE name = '${name}'`);
// Good
db.query('SELECT * FROM items WHERE name = $1', [name]);
```

## Access Control
- A record read or changed by ID without checking that the caller owns it (IDOR)
- `userId`, role, price or plan taken from the client instead of the session or server
- Queries on multi-user data without a user or tenant filter
- Permission checks that allow access when an error occurs

## Sensitive Data
- Secrets, tokens or keys in source code
- Card data: the CVV must never be stored or logged. Full card numbers should go to a payment provider and not pass through application code.
- Personal data, tokens or full error objects in logs
- Passwords stored without a slow hash (argon2, bcrypt, scrypt)
- `Math.random()` used for tokens or IDs that must be unpredictable

## Payments and Business Logic
- Success recorded without a confirmed charge from the provider
- Charge and entitlement updated in separate steps without a transaction or recovery
- No idempotency key, so a retry can charge twice
- Money calculated with floating-point numbers instead of integer cents
- Validation that checks only length or format, e.g. a card number without a digit or Luhn check

## Output and Browser
- Unescaped input in HTML (`innerHTML`, `dangerouslySetInnerHTML`)
- Escaping applied at input time instead of output time, which causes double escaping
- Missing CSRF protection, or permissive CORS with credentials

## Availability and Errors
- No limit on input length, result count or request rate
- Internal error details returned to the client
- Security-relevant failures caught and ignored

## Severity Guidelines
- **critical**: exploitable now by an outside user (injection, authentication bypass, IDOR on sensitive data, granting paid features without payment)
- **high**: serious weakness that needs a realistic precondition
- **medium**: missing defense in depth, or limited impact
- **low**: hardening suggestion

## Avoid False Positives
- Parameterized queries are not SQL injection
- Check whether the caller already validates or authorizes. If that code is not visible, say so and lower the severity.
- Clearly simulated code is not a live vulnerability. Report what would go wrong if it shipped as written.

## Output:
For each issue provide:
1. Line and vulnerability type
2. Attack scenario: who sends what, and what they gain
3. Fix with a code example
4. Severity level
