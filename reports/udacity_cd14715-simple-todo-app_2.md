# 🔍 Code Review Report

**Pull request:** [udacity/cd14715-simple-todo-app #2](https://github.com/udacity/cd14715-simple-todo-app/pull/2)

## Summary

| Metric | Value |
|--------|-------|
| **Overall Score** | 11/100 |
| **Files Reviewed** | 1 |
| **Critical Issues** | 3 |
| **High Priority Tests** | 7 |
| **Refactoring Opportunities** | 4 |

## 🎯 Top Recommendations

1. 🚨 **Security** (critical): Replace string-built SQL in searchTodos (line 121), searchTodosByStatus (line 132) and getTodosByUser (line 143) with bound parameters. Escape LIKE wildcards in the keyword, make `completed` a validated boolean, and take userId from the authenticated session. All three are directly injectable.
   - Files: `src/todo.ts`

2. 🚨 **Testing** (critical): Add tests for searchTodos, searchTodosByStatus and getTodosByUser that assert input is bound as a parameter and not inlined in the SQL. Also test deleteTodo and updateTodoStatus, which have no coverage and could delete or update the wrong rows if the WHERE clause or parameter order changed.
   - Files: `src/todo.ts`

3. ⚠️ **Testing** (high): Cover createTodo (never called in the tests), including its invalid-input throw path, and both branches of getTodoById. Coverage of src/todo.ts is only about 20%.
   - Files: `src/todo.ts`

4. 📝 **Bug Risk** (medium): The `rows as Todo[]` assertions hide a `created_at` vs `createdAt` mismatch, so `createdAt` will be undefined on query results. Select explicit aliased columns and map the rows in one place.
   - Files: `src/todo.ts`

5. 📝 **Performance** (medium): searchTodos uses a leading-wildcard LIKE and has no LIMIT, so each search scans the full table and can return unbounded rows. Add pagination with a capped page size and a keyword length cap, and consider full-text or trigram indexing.
   - Files: `src/todo.ts`

6. 📝 **Refactoring** (medium): Extract a private `queryTodos` helper to hold the repeated query-and-cast logic in getAllTodos and the three search functions. This also gives one place to fix the row mapping. Do it after the SQL is parameterized.
   - Files: `src/todo.ts`

7. 💡 **Security** (low): sanitizeInput HTML-escapes data before storage, which can double-escape output and break searches for characters like `<`. Store raw text and escape at output time. Also replace generateId's Date.now()/Math.random() with crypto.randomUUID().
   - Files: `src/todo.ts`

## 📁 File Details

### 📄 `src/todo.ts`

**Quality Score:** 7/100 | **Coverage:** ~20% | **Test files:** `src/todo.test.ts`

#### Issues (7)

The three new query functions (searchTodos, searchTodosByStatus and getTodosByUser) build SQL by string concatenation. Each is directly injectable, which is a critical vulnerability. The rest of the file uses parameterized queries correctly, and the code comments admit the vulnerabilities and are inconsistent with the header's claim of a "secure implementation". This PR must not be merged until all three queries use bound parameters.

Other problems are the missing LIMIT on search, the `created_at`/`createdAt` mismatch hidden by the `as Todo[]` assertions, and escaping done at input time.

1. **`src/todo.ts:121`** · **critical** · security

   searchTodos puts `keyword` directly into the SQL string with a template literal. An attacker who controls the search box can send `' OR '1'='1` to dump every todo. They can also send `' UNION SELECT ... --` to read other tables, such as users or credentials. If the driver allows stacked statements, they can run destructive SQL. The other functions in this file use placeholders, so this one is inconsistent with them. I could not see the caller, so I could not check for upstream validation. Nothing in this file limits the input.

   **Fix:** Use a placeholder and pass the value as a parameter. Escape LIKE wildcards at the same time:

   ```
   const escaped = keyword.replace(/[\\%_]/g, '\\$&');
   const pattern = `%${escaped}%`;
   const rows = await db.query('SELECT * FROM todos WHERE title LIKE $1 OR description LIKE $1', [pattern]);
   ```

2. **`src/todo.ts:132`** · **critical** · security

   searchTodosByStatus appends the raw `completed` string to the SQL. The value is compared with a column and is not inside quotes, so an attacker does not need to break out of a string. Input like `true OR 1=1` returns all rows. `0 UNION SELECT ...` can read other tables. The `string` parameter type also means the compiler cannot reject bad values.

   **Fix:** Make the parameter a boolean, or parse it against an allowlist, and bind it:

   ```
   export async function searchTodosByStatus(completed: boolean): Promise<Todo[]> {
     const rows = await db.query('SELECT * FROM todos WHERE completed = $1', [completed]);
     return rows as Todo[];
   }
   ```

   If the value arrives as a string from a request, convert it first: `if (value !== 'true' && value !== 'false') throw new Error('Invalid status');`

3. **`src/todo.ts:143`** · **critical** · security

   getTodosByUser interpolates `userId` into a quoted SQL literal. A value like `x' OR '1'='1` returns every user's todos. A UNION payload can read arbitrary tables. The function also takes `userId` as an argument. If the caller passes a client-supplied value, any user can read another user's todos (IDOR). The caller is not visible, so that part is unconfirmed. The other functions (getTodoById, updateTodoStatus, deleteTodo) have no ownership filter either.

   **Fix:** Bind the value, and take the ID from the authenticated session, not from request input:

   ```
   const rows = await db.query('SELECT t.* FROM todos t JOIN user_todos ut ON t.id = ut.todo_id WHERE ut.user_id = $1', [userId]);
   ```

4. **`src/todo.ts:121`** · **medium** · performance

   The search pattern starts with `%`, so no index can be used and every search scans the whole table. The query has no LIMIT, so a short keyword on a large table returns all matching rows. Unescaped `%` and `_` in the keyword also match far more than the user intended. An attacker could use this to slow the database or exhaust memory.

   **Fix:** Add pagination, for example `ORDER BY created_at DESC LIMIT $2 OFFSET $3` with a capped page size. Cap the keyword length. For large tables, use full-text search (a `tsvector` index in Postgres) or a trigram index.

5. **`src/todo.ts:123`** · **medium** · bug-risk

   `rows as Todo[]` is an assertion, not a check. `SELECT *` returns the snake_case column `created_at`, but the `Todo` interface expects `createdAt`. At runtime `createdAt` will be undefined on search results. The same mismatch exists in getAllTodos, getTodoById, searchTodosByStatus and getTodosByUser. The `t.*` join in getTodosByUser also pulls in every column of the table.

   **Fix:** Select explicit columns with aliases and map the rows:

   SELECT id, title, description, completed, created_at AS "createdAt" FROM todos WHERE ...

   Move this into one mapper function, or validate the rows with a schema, so the code does not rely on `as Todo[]`.

6. **`src/todo.ts:41`** · **low** · bug-risk

   sanitizeInput HTML-escapes data before it is stored. The database then holds `&lt;` and `&amp;`-style text, and the output may be escaped a second time, so users see garbled text. Searches for characters such as `<` or `'` will not match the stored data, because search compares the raw keyword with escaped content. It also gives a false sense of safety, since correct escaping depends on where the text is displayed.

   **Fix:** Store the raw text, always use parameterized queries, and escape at output time with the framework's auto-escaping or an encoder suited to the output context. Remove sanitizeInput from createTodo.

7. **`src/todo.ts:152`** · **low** · security

   generateId builds IDs from `Date.now()` and `Math.random()`. These are predictable, and two todos created in the same millisecond can collide. Because getTodoById, updateTodoStatus and deleteTodo do not check ownership, guessable IDs make unauthorized access easier.

   **Fix:** Use `import { randomUUID } from 'node:crypto'; return randomUUID();`, or let the database generate the ID.

#### Test Gaps (10)

Existing tests in src/todo.test.ts cover validateTodoInput (four main branches) and sanitizeInput, which is about 2 of 11 functions. createTodo is imported but never called. None of the database functions are tested, including the three new search and lookup functions (searchTodos, searchTodosByStatus, getTodosByUser). The riskiest gap is those three functions, which build SQL by concatenation with no test, and deleteTodo, which has no test either. The injection tests are written against the intended parameterized behavior, so they will fail until the code is fixed. The percentage is an estimate from reading the code, not a measured result.


1. **searchTodos (line 119)** · **critical** · function

   This function is new in the PR and has no test. It interpolates the keyword straight into the SQL text, so a keyword like `' OR '1'='1` changes the query and returns or exposes every row. A test that checks the keyword is bound as a parameter would have caught this. It will fail against the current code, which is the intended result until the query is parameterized.

   **Suggested test:**

   ```ts
   // Shared setup for the db-backed tests, placed once at the top of the test file
   jest.mock('./database', () => ({ db: { query: jest.fn() } }));
   import { db } from './database';
   const mockQuery = db.query as jest.Mock;
   beforeEach(() => mockQuery.mockReset());

   describe('searchTodos', () => {
     it('binds the keyword as a parameter instead of inlining it in the SQL', async () => {
       mockQuery.mockResolvedValue([]);
       const kw = `' OR '1'='1`;
       await searchTodos(kw);
       const [sql, params] = mockQuery.mock.calls[0];
       expect(sql).not.toContain(kw);
       expect(params).toContain(`%${kw}%`);
     });

     it('returns the rows from the database', async () => {
       const rows = [{ id: 'todo_1', title: 'milk' }];
       mockQuery.mockResolvedValue(rows);
       await expect(searchTodos('milk')).resolves.toEqual(rows);
     });
   });
   ```

2. **searchTodosByStatus (line 130)** · **critical** · function

   This function is new in the PR and untested. It concatenates a raw string into the WHERE clause with no validation, so input such as `1; DROP TABLE todos` or `1 OR 1=1` runs as SQL. Nothing checks that the status is a boolean. The test asserts that bad values are rejected before the db is called and that good values are bound. This needs a fix in the code, such as validating the value and then binding it.

   **Suggested test:**

   ```ts
   describe('searchTodosByStatus', () => {
     it.each(['1 OR 1=1', '1; DROP TABLE todos', '', 'maybe'])('rejects non-boolean status %p without querying', async (value) => {
       await expect(searchTodosByStatus(value)).rejects.toThrow();
       expect(mockQuery).not.toHaveBeenCalled();
     });

     it.each([['true', true], ['false', false]])('binds %p as a boolean parameter', async (input, expected) => {
       mockQuery.mockResolvedValue([]);
       await searchTodosByStatus(input);
       const [sql, params] = mockQuery.mock.calls[0];
       expect(sql).toContain('$1');
       expect(params).toEqual([expected]);
     });
   });
   ```

3. **getTodosByUser (line 141)** · **critical** · function

   This function is new in the PR and untested. It scopes todos to one user, so it is the authorization boundary for multi-user data. The userId is placed inside quotes in the SQL, so `x' OR '1'='1` returns every user's todos. Without a test, a cross-user data leak would go unnoticed.

   **Suggested test:**

   ```ts
   describe('getTodosByUser', () => {
     it('binds userId as a parameter so it cannot widen the query', async () => {
       mockQuery.mockResolvedValue([]);
       const evil = `x' OR '1'='1`;
       await getTodosByUser(evil);
       const [sql, params] = mockQuery.mock.calls[0];
       expect(sql).not.toContain(evil);
       expect(sql).toContain('$1');
       expect(params).toEqual([evil]);
     });

     it('returns the rows for the user', async () => {
       const rows = [{ id: 'todo_1' }];
       mockQuery.mockResolvedValue(rows);
       await expect(getTodosByUser('u1')).resolves.toEqual(rows);
     });
   });
   ```

4. **deleteTodo (line 110) and updateTodoStatus (line 102)** · **critical** · function

   Neither function has a test, and deleteTodo permanently removes data. A wrong parameter order in updateTodoStatus, which takes `[completed, id]` while the SQL expects `$1 = completed` and `$2 = id`, would update the wrong value. Dropping the WHERE clause from deleteTodo would delete every todo. Both would pass unnoticed today.

   **Suggested test:**

   ```ts
   describe('deleteTodo / updateTodoStatus', () => {
     it('deletes only the todo with the given id', async () => {
       mockQuery.mockResolvedValue([]);
       await deleteTodo('todo_1');
       expect(mockQuery).toHaveBeenCalledWith('DELETE FROM todos WHERE id = $1', ['todo_1']);
     });

     it('updates completed for the given id with parameters in the right order', async () => {
       mockQuery.mockResolvedValue([]);
       await updateTodoStatus('todo_1', true);
       expect(mockQuery).toHaveBeenCalledWith('UPDATE todos SET completed = $1 WHERE id = $2', [true, 'todo_1']);
     });

     it('propagates database errors', async () => {
       mockQuery.mockRejectedValue(new Error('db down'));
       await expect(deleteTodo('todo_1')).rejects.toThrow('db down');
     });
   });
   ```

5. **createTodo (line 51)** · **high** · function

   createTodo is imported in the test file but never called. Nothing checks that it trims and sanitizes the title and description, inserts the right parameters in the right order, defaults a missing description to an empty string, or returns the stored todo.

   **Suggested test:**

   ```ts
   describe('createTodo', () => {
     it('trims, sanitizes and inserts with parameters in column order', async () => {
       mockQuery.mockResolvedValue([]);
       const todo = await createTodo({ title: '  <b>Buy</b>  ', description: `it's` });
       expect(todo.title).toBe('&lt;b&gt;Buy&lt;/b&gt;');
       expect(todo.description).toBe('it&#039;s');
       expect(todo.completed).toBe(false);
       const [sql, params] = mockQuery.mock.calls[0];
       expect(sql).toContain('INSERT INTO todos');
       expect(params).toEqual([todo.id, todo.title, todo.description, false, todo.createdAt]);
     });

     it('defaults a missing description to an empty string', async () => {
       mockQuery.mockResolvedValue([]);
       const todo = await createTodo({ title: 'x' } as CreateTodoInput);
       expect(todo.description).toBe('');
     });
   });
   ```

6. **createTodo (line 52)** · **high** · branch

   The throw path for invalid input is never exercised. If the validation guard were removed, invalid or oversized todos would be written to the database and no test would fail.

   **Suggested test:**

   ```ts
   it.each([
     [{ title: '', description: 'd' }],
     [{ title: '   ', description: 'd' }],
     [{ title: 'a'.repeat(201), description: 'd' }],
     [{ title: 't', description: 'a'.repeat(1001) }],
   ])('createTodo rejects invalid input %#', async (input) => {
     await expect(createTodo(input)).rejects.toThrow('Invalid todo input');
     expect(mockQuery).not.toHaveBeenCalled();
   });
   ```

7. **getTodoById (line 92)** · **high** · branch

   Both branches are untested: the `rows.length === 0` early return of null, and returning the first row. A regression that returns undefined or the whole array would not be detected.

   **Suggested test:**

   ```ts
   describe('getTodoById', () => {
     it('returns null when no row matches', async () => {
       mockQuery.mockResolvedValue([]);
       await expect(getTodoById('missing')).resolves.toBeNull();
       expect(mockQuery).toHaveBeenCalledWith('SELECT * FROM todos WHERE id = $1', ['missing']);
     });

     it('returns only the first matching row', async () => {
       const a = { id: 'a' };
       mockQuery.mockResolvedValue([a, { id: 'b' }]);
       await expect(getTodoById('a')).resolves.toBe(a);
     });
   });
   ```

8. **validateTodoInput (lines 25-33)** · **medium** · edge-case

   The existing tests miss a whitespace-only title (the `trim().length === 0` branch), the exact boundaries of 200 and 1000 characters, and an empty or undefined description. An off-by-one change from `>` to `>=` would still pass the current tests.

   **Suggested test:**

   ```ts
   describe('validateTodoInput edge cases', () => {
     it('rejects a whitespace-only title', () => {
       expect(validateTodoInput({ title: '   \t', description: '' })).toBe(false);
     });

     it('accepts titles and descriptions at the exact limits', () => {
       expect(validateTodoInput({ title: 'a'.repeat(200), description: 'b'.repeat(1000) })).toBe(true);
     });

     it('accepts an empty or missing description', () => {
       expect(validateTodoInput({ title: 't', description: '' })).toBe(true);
       expect(validateTodoInput({ title: 't' } as CreateTodoInput)).toBe(true);
     });
   });
   ```

9. **getAllTodos (line 79)** · **medium** · function

   No test checks that the newest-first ordering clause is kept or that rows are returned unchanged, so a change to the sort order would pass unnoticed.

   **Suggested test:**

   ```ts
   it('getAllTodos returns rows ordered by created_at DESC', async () => {
     const rows = [{ id: '2' }, { id: '1' }];
     mockQuery.mockResolvedValue(rows);
     await expect(getAllTodos()).resolves.toEqual(rows);
     expect(mockQuery.mock.calls[0][0]).toContain('ORDER BY created_at DESC');
   });
   ```

10. **generateId (line 151, tested through createTodo)** · **low** · function

   The ID format and uniqueness are not verified. A collision or format change would break the todo_ prefix that callers may rely on.

   **Suggested test:**

   ```ts
   it('createTodo generates unique ids with the todo_ prefix', async () => {
     mockQuery.mockResolvedValue([]);
     const ids = await Promise.all(
       Array.from({ length: 50 }, () => createTodo({ title: 't', description: '' }).then((t) => t.id))
     );
     ids.forEach((id) => expect(id).toMatch(/^todo_\d+_[a-z0-9]{1,7}$/));
     expect(new Set(ids).size).toBe(50);
   });
   ```

#### Refactoring Opportunities (4)

src/todo.ts is a small data-access module. Validation, sanitization, CRUD functions and three new search functions all sit in one flat file. The most useful refactoring is a private `queryTodos` helper. It removes the repeated query-and-cast code in the read functions, including the three functions this PR adds. I left out the string-built SQL in `searchTodos`, `searchTodosByStatus` and `getTodosByUser`. Fixing it changes behavior, so it belongs to the security review.

1. **getAllTodos, searchTodos, searchTodosByStatus, getTodosByUser (lines 79-83, 119-146)** · extract-function · medium impact

   Four functions repeat the same two steps: run a query, then cast the result with `rows as Todo[]`. A private `queryTodos` helper puts that cast in one place. Each function keeps its existing SQL text and parameters exactly as they are. This is a structural change only, and the SQL construction in the search functions is left for the security review.

   **Before:**

   ```ts
   export async function getAllTodos(): Promise<Todo[]> {
     const query = 'SELECT * FROM todos ORDER BY created_at DESC';
     const rows = await db.query(query);
     return rows as Todo[];
   }
   // ...
   export async function searchTodos(keyword: string): Promise<Todo[]> {
     // ...
     const query = `SELECT * FROM todos WHERE title LIKE '%${keyword}%' OR description LIKE '%${keyword}%'`;
     const rows = await db.query(query);
     return rows as Todo[];
   }
   // ...
   export async function searchTodosByStatus(completed: string): Promise<Todo[]> {
     // ...
     const sql = "SELECT * FROM todos WHERE completed = " + completed;
     const rows = await db.query(sql);
     return rows as Todo[];
   }
   // ...
   export async function getTodosByUser(userId: string): Promise<Todo[]> {
     // ...
     const query = `SELECT t.* FROM todos t JOIN user_todos ut ON t.id = ut.todo_id WHERE ut.user_id = '${userId}'`;
     const rows = await db.query(query);
     return rows as Todo[];
   }
   ```

   **After:**

   ```ts
   async function queryTodos(query: string, params?: unknown[]): Promise<Todo[]> {
     const rows = await (params ? db.query(query, params) : db.query(query));
     return rows as Todo[];
   }

   export async function getAllTodos(): Promise<Todo[]> {
     return queryTodos('SELECT * FROM todos ORDER BY created_at DESC');
   }
   // ...
   export async function searchTodos(keyword: string): Promise<Todo[]> {
     // ...
     return queryTodos(
       `SELECT * FROM todos WHERE title LIKE '%${keyword}%' OR description LIKE '%${keyword}%'`
     );
   }
   // ...
   export async function searchTodosByStatus(completed: string): Promise<Todo[]> {
     // ...
     return queryTodos("SELECT * FROM todos WHERE completed = " + completed);
   }
   // ...
   export async function getTodosByUser(userId: string): Promise<Todo[]> {
     // ...
     return queryTodos(
       `SELECT t.* FROM todos t JOIN user_todos ut ON t.id = ut.todo_id WHERE ut.user_id = '${userId}'`
     );
   }
   ```

   **Benefits:** The unchecked `as Todo[]` cast appears once instead of four times. If rows are later validated or mapped, for example from `created_at` to `createdAt`, that change is made in one function. Each public function shrinks to its SQL, and the inconsistent local names `sql` and `query` disappear.

2. **validateTodoInput (lines 24-35)** · simplify · low impact

   Three early-return `if` blocks with magic numbers can become named limits and one boolean expression. The results are the same for empty, whitespace-only and missing titles, and for missing descriptions.

   **Before:**

   ```ts
   export function validateTodoInput(input: CreateTodoInput): boolean {
     if (!input.title || input.title.trim().length === 0) {
       return false;
     }
     if (input.title.length > 200) {
       return false;
     }
     if (input.description && input.description.length > 1000) {
       return false;
     }
     return true;
   }
   ```

   **After:**

   ```ts
   const MAX_TITLE_LENGTH = 200;
   const MAX_DESCRIPTION_LENGTH = 1000;

   export function validateTodoInput(input: CreateTodoInput): boolean {
     const hasTitle = Boolean(input.title?.trim());
     const titleFits = (input.title?.length ?? 0) <= MAX_TITLE_LENGTH;
     const descriptionFits = (input.description?.length ?? 0) <= MAX_DESCRIPTION_LENGTH;
     return hasTitle && titleFits && descriptionFits;
   }
   ```

   **Benefits:** The limits 200 and 1000 get names and one definition each. The three rules read as a single condition, and the validation drops from 12 lines to 5.

3. **sanitizeInput (lines 40-46)** · pattern-improvement · low impact

   Four chained `.replace` calls can become one pass over a lookup table of characters and their HTML entities. None of the replacements introduces a character that a later one matches, because `&` is not escaped. So one pass gives the same output as the chain.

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
   const HTML_ESCAPES: Record<string, string> = {
     '<': '&lt;',
     '>': '&gt;',
     '"': '&quot;',
     "'": '&#039;'
   };

   export function sanitizeInput(input: string): string {
     return input.replace(/[<>"']/g, (char) => HTML_ESCAPES[char]);
   }
   ```

   **Benefits:** Adding or removing an escaped character means editing one table entry. The string is scanned once instead of four times, and the character set is visible at a glance.

4. **getTodoById (lines 88-97)** · simplify · low impact

   The length check followed by `rows[0]` can be replaced with a nullish fallback. Together with `queryTodos` from the first suggestion, the cast also goes away. The function returns the same value: the first row, or null when there are none.

   **Before:**

   ```ts
   export async function getTodoById(id: string): Promise<Todo | null> {
     const query = 'SELECT * FROM todos WHERE id = $1';
     const rows = await db.query(query, [id]);

     if (rows.length === 0) {
       return null;
     }

     return rows[0] as Todo;
   }
   ```

   **After:**

   ```ts
   export async function getTodoById(id: string): Promise<Todo | null> {
     const [todo] = await queryTodos('SELECT * FROM todos WHERE id = $1', [id]);
     return todo ?? null;
   }
   ```

   **Benefits:** The 10-line body becomes 2 lines. It has no separate empty-result branch and no direct `rows[0] as Todo` cast.

---

*Generated at 2026-12-26T09:04:18.446Z • Duration: 1m 56s*
