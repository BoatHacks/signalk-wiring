# Vendored for the standalone site

- `sql-wasm.js`, `sql-wasm.wasm`: sql.js 1.17.0 (SQLite compiled to wasm),
  from the `dist/` folder of its npm package. MIT, see `sql.js-LICENSE`.

Committed like the files in `public/vendor/`. They are not part of the npm
package. To update: `npm pack sql.js@<version>`, extract, replace the two files
and the license.
