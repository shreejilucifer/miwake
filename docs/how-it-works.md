# How it works

```mermaid
flowchart LR
  A[Old and new version from git] --> B[Read each function into steps, with the condition for each]
  B --> C[Match functions, including moved and renamed ones]
  C --> D[Compare conditions with a solver]
  D --> E[Group changes that come from one decision]
  E --> F[Review, answer, save]
  F --> G[Check later changes against saved answers]
```

1. **Read** (`src/extract.ts`). The TypeScript parser turns each function, handler and callback into steps: returns, throws,
   calls, assignments, things shown on screen and values. Each step has the condition under which it happens.
2. **Compare** (`src/compare.ts`, `src/logic.ts`). For each step, the [Z3](https://github.com/Z3Prover/z3) solver answers
   whether it now happens in more, fewer, different or the same cases. This is why rewriting an `if` as an early return
   raises no question, while dropping one condition does.
3. **Group.** A new early exit affects every step after it. It is reported once, with the steps it affects.
4. **Review** (`src/repo.ts`, `src/view.html`). A small server on your own computer shows the page. Only the link it
   prints, which contains a random key, can open it.
5. **Remember.** An answer is saved as "in these cases, this step must (or must not) happen", not as text, so it still
   applies when the code is written differently.

## Limits

- Each function is read alone. A changed helper is reported in the helper, not in everything that calls it.
- The same text is assumed to mean the same value. A variable that changes between two checks can be misread.
- Class names, styles and logging are not tracked as steps. Changes to them appear under Glance.
- `break` and `continue` inside loops, and errors thrown inside `try`, are only roughly modelled.
- If a function with a saved answer is renamed or split, the answer can't be checked. The review says so.
- Glance means no tracked step changed. It does not mean the change is safe.
