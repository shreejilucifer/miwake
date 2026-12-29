# Contributing

The most useful thing you can send is a small before and after example where Miwake asked a pointless question or
missed a real change. Please don't include private code.

```sh
npm install
npm test
npm run typecheck
npm run demo      # try your change on the sample shop
```

Node runs the TypeScript in `src/` directly, so there is nothing to build while you work. `npm run build` makes the
version that gets installed.

- Add a test for every behaviour you change. `test/compare.test.ts` has short before and after pairs to copy.
- A change that must stay silent, such as a harmless rewrite, goes in the `quiet` list there.
- If you change how the review looks, run `npm run media` to record the images again. It needs Chrome and ffmpeg.
