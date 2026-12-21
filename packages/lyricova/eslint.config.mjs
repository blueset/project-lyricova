import react from "@ysknsid25/eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import next from "@next/eslint-plugin-next";
import base from "../../eslint.base.mjs";
import prettier from "eslint-config-prettier";

export default [
  {
    ignores: [
      "dist/**",
      ".next/**",
      "coverage/**",
      "**/*.d.ts",
      "src/public/**",
      "src/types/**",
      "node_modules/**",
    ],
  },
  ...base,
  react.configs.flat.recommended,
  react.configs.flat["jsx-runtime"],
  {
    // Hooks 7 presets also enable React Compiler checks. Keep the existing policy.
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  next.configs.recommended,
  next.configs["core-web-vitals"],
  {
    settings: {
      react: {
        version: "detect",
      },
    },
    rules: {
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "@next/next/no-img-element": "off",
      "react/display-name": "warn",
    },
  },
  prettier,
];
