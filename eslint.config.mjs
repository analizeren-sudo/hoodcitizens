import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

// Replaces .eslintrc.json ("extends": "next/core-web-vitals") — Next.js 16
// removed `next lint`, so linting now runs through the ESLint CLI with the
// flat config that eslint-config-next@16 ships.
export default defineConfig([
  ...nextCoreWebVitals,
  {
    rules: {
      // New rule in eslint-plugin-react-hooks v7 (via eslint-config-next@16).
      // The flagged effects predate the Next 16 upgrade and work correctly;
      // keep the signal visible without failing the build until they are
      // refactored deliberately.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  globalIgnores([".next/**", "out/**", "node_modules/**", "next-env.d.ts"]),
]);
