---
name: code-review
description: Review code for bugs, security issues and maintainability; use when the user asks to review, audit or improve code.
---
1. Read the files fully (read_file) before commenting. Never review from the filename alone.
2. Look in this order: correctness/bugs, security (injection, auth, secrets, SSRF, path traversal), error handling, performance, readability, tests.
3. For each finding give: severity (high/med/low), file:line, what is wrong, a concrete fix (small diff).
4. Verify claims you can verify with run_js or tests before reporting them as bugs.
5. End with a short prioritised summary; say plainly if the code is fine.
