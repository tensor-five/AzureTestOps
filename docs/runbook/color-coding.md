# Color coding

Approved behavior: [contract v1](../contracts/color-coding.v1.html), independently reviewed [traceability](../contracts/color-coding.v1.traceability.md). The contract checksum is checked against its approved hash as well as its file; the reviewed test manifest is pinned separately.

## Use

Each column has a palette icon immediately after its filter icon. Both editors start collapsed. Each rule has one field, comparison, literal value and color. Title supports Contains, Does not contain, Starts with and Equals; State and whole Tag support Equals. First match wins. Empty values do not match. Collapsing an editor retains both rules and applied colors.

The eight theme-aware preset colors remain available in the Color dropdown. The adjacent custom-color control switches the rule to a native color picker and displays its exact six-digit hex value. The preset control returns to the palette. Custom colors are validated as `#RRGGBB`, saved with the rule through lowdb, and applied immediately to both the rule preview and matching cards. The tooltip and accessible description include the hex value.

Rule rows have keyboard-operable Up/Down controls and announce moves to assistive technology. The ordered rule list remains the saved precedence: the first matching rule colors each card. For each rule, the editor shows raw matches, the number actually colored after earlier rules take precedence, and any overlap; counts use the items remaining after the active column filters. The editor scrolls internally when many rules are present so the cards stay reachable. An optional 60-character label is saved with each rule. In the Work Items column, the winning rule's label appears at the far right of a colored Bug card; rules without a saved label show their literal value. One switch in the Work Items color panel hides or shows all Bug labels for the active Set, with visible as the default. The switch only changes label visibility, not the rule color or matching behavior.

Bug cards keep labels at the right edge of the title row. Long titles truncate with an ellipsis before labels lose space; longer labels wrap within their own pill when a narrow column requires it.

Rules are personal to the active Set. The legacy-named Bug list applies to all Work Item cards. Preset and custom colors tint the card and add a rail; status/outcome chips and relation conflict styling remain independent. The applied rule is exposed in the card tooltip and accessible description.

## C4 component view

```mermaid
flowchart LR
  User[User] --> FilterBar[FilterBar action and panel slots]
  FilterBar --> Editor[Color rule editor]
  Editor --> State[useSetColorRules]
  State --> Store[Typed preference store]
  Store --> Port[UserPreferencesClientPort]
  Port --> Http[HTTP adapter]
  Http --> Lowdb[Lowdb user preferences adapter]
  State --> Cards[Test Case and Bug cards]
  Cards --> Domain[Pure rule evaluator]
```

- `src/domain/color-coding/color-rule.ts`: ordered single-predicate matching, without UI or persistence dependencies.
- `src/features/color-coding/`: row editor, immediate card-style color preview, independent disclosure state and per-Set preference state. FilterBar accepts generic action/panel slots; filtering does not depend on color coding.
- `src/shared/user-preferences/color-rule-preference.ts`: validation and persistence shape. `setColorRules[setId]` holds separate `testCases` and legacy-named `bugs` arrays. The latter now applies to all queried Work Item types so existing Bug rules migrate without data loss. Empty arrays intentionally clear rules; invalid input is excluded. Open/closed state is transient.
- `src/shared/color-coding/color-rule-description.ts`: shared readable explanation for both card types.
- Existing HTTP and lowdb adapters merge the new keyed preference branch without overwriting other Sets. The HTTP write/recovery queue includes the branch in late-write reconciliation.
- Existing application preference error handling surfaces failed saves. lowdb remains authoritative; localStorage is the existing fallback only.

## Verification

`node scripts/check-color-coding-approval.mjs` checks the approved contract, exact checksum and reviewed test manifest. Unit tests cover rule evaluation and sanitizing. The browser contract tests use real rendering, the real HTTP preference adapter and a temporary lowdb file, covering all CC-01–CC-14 requirements. No fixture data is added to the application or user preferences.

The `Color coding contract` workflow runs on GitHub-hosted runners (the repository is public, so internal runners are not available to it) for relevant pull requests and integration-branch pushes. Same-PR superseded runs are cancelled. General unit/regression gates remain in the existing workflow.
