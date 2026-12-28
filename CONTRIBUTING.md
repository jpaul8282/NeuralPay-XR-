# Contributing to NeuralPay XR

Thank you for contributing to NeuralPay XR. Follow these architectural, security, and XR design conventions so every pull request remains compatible with both desktop simulators and Android XR headsets.

## Architecture Rules

1. **XR Blocks + Vanilla TypeScript Only**:
   - Do **not** introduce React, JSX, hooks, or `.tsx` files.
   - Author scene logic as `xb.Script` / `xb.MeshScript` classes in `.ts` modules.
   - Never create a second `THREE.WebGLRenderer`, `requestAnimationFrame` loop, or `OrbitControls`.
2. **Spatial UI Constraints**:
   - Import controls directly from `'xrblocks'` (`UICard`, `UIPanel`, `UIButton`, `UIText`, `UIToggle`, `UIDropdown`, `UISlider`, `UIProgress`, `UIScrollView`, `UITextInput`).
   - Do **not** use `borderTopWidth` in `UIStyle` — use `1px` `UIPanel` hairlines (`height: 1`).
   - Do **not** combine `children` with `label`/`icon` on `UIButton`.
   - Maintain world-space sizes in **meters** (`UICard.size`).
3. **Zero External Broken Assets**:
   - Keep audio procedural (`src/sound.ts`), QR codes inline SVG (`src/security.ts`), and docs badges local SVG (`docs/badges/`).
4. **Internationalization (`EN | NL`)**:
   - Add new UI strings to both `EN` and `NL` inside `src/i18n.ts` (`UiStrings` interface).

## Security & FraudGuard Checklist

Before submitting changes:

- [ ] No API keys, tokens, or secrets committed (verify `.env.example` stays secret-free).
- [ ] New IBAN/payout flows pass through `validateIban()`, `validateBic()`, `checkDailyCap()`, and PIN lock guard.
- [ ] New CSV/XML/HTML exports pass dynamic values through `escapeCsvCell()` / `escapeXml()`.
- [ ] No `innerHTML`, `eval`, `window.alert`, or `window.open`.
- [ ] `bun run lint` (`tsc --noEmit`) and `bun run build` both exit `0`.

## Local Development Workflow

```bash
bun install --frozen-lockfile
bun run lint
bun run build
bun run dev
```

## Commit Style

Use concise Conventional Commits:

- `feat:` New spatial feature or financial workflow
- `fix:` Bugfix or WebXR compatibility fix
- `security:` FraudGuard rule, crypto hardening, or sanitization update
- `docs:` README, User Manual, badges, or specification updates
- `chore:` Tooling, lockfile, or config maintenance
