---
name: typescript-patterns
description: Analyzes TypeScript code for type safety, common typing mistakes, and idiomatic TypeScript patterns. Use when reviewing .ts or .tsx files.
---

# TypeScript Patterns Analyzer

What to check in TypeScript code, and what usually goes wrong.

## Type Safety
- `any`, whether explicit or implicit (untyped `JSON.parse`, database rows, `catch` values, `fetch().json()`). Prefer `unknown` plus narrowing or schema validation.
- Type assertions (`as X`) and non-null assertions (a trailing exclamation mark) that hide a real possibility
- Data from outside the program (requests, database rows, env vars, JSON) trusted by type alone. Types are erased at runtime, so validate at the boundary.
- `parseInt(x)` without checking for `NaN`

```typescript
// Bad: the type is a promise nobody checked
const user = JSON.parse(body) as User;

// Good: validated at runtime
const user = UserSchema.parse(JSON.parse(body));
```

## Modeling
- Use a discriminated union instead of several optional fields that depend on each other
- Give a repeated literal union one named type, or derive it with `typeof` / `keyof`
- Use `satisfies` to check an object without widening its type
- Use `Record<Union, T>` for lookup tables, so that a missing case is a compile error
- Use `readonly` and `as const` for data that must not change

```typescript
const PRICES = { basic: 5, pro: 20 } as const satisfies Record<string, number>;
type Plan = keyof typeof PRICES;
```

## Null Handling
- `||` used for defaults where `0`, `''` or `false` is valid. Use `??`.
- Indexed access (`rows[0]`) treated as always defined
- A union handled by `switch` or `if` without an exhaustive `never` check

## Async Code
- Floating promises (not awaited, returned or handled)
- Independent awaits run one after another, where `Promise.all` would be safe
- `async` callbacks passed to `forEach`
- Throwing for some failures and returning `false` for others in the same function

## Modules and API Surface
- Missing `import type` for type-only imports when `isolatedModules` is on
- Exported functions without explicit return types
- Internal types or helpers exported without need

## Testing Notes
- Cover each member of a union, and the narrowing branch for invalid values
- Test runtime validation with malformed input, which the compiler cannot catch
- Mock typed dependencies at the module boundary, without `as any`

## Severity Guidelines
- **high**: unchecked external data or a floating promise that causes a realistic failure
- **medium**: `any` or an unsafe assertion that hides a possible bug
- **low**: missing return type, or a more precise type is available

## Output:
For each issue provide:
1. Line and the exact expression
2. The runtime failure the type system is not preventing
3. Corrected TypeScript
4. Severity level
