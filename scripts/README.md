# Grammar generation

The generator reads the keyword table and function catalogue at a pinned revision of the sibling `../jbc-language` Git repository. Its hand-written rules follow the reference scanner notes and the `jbcc` lexer. Run `npm run generate` after changing the rules or updating the pinned revision, and check in the generated file under `syntaxes/`. Run `npm run generate -- --check` to verify it is current.
