import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import ts from 'typescript'

// Load each real route source without initializing its live payment/auth providers.
it.each([
  ['total-typescript', true],
  ['epic-react', true],
  ['epic-web', true],
  ['testing-javascript', true],
  ['badass', false],
])('%s configures public feedback as %s', (app, expected) => {
  const path = resolve(
    __dirname,
    '../../../../apps',
    app,
    'src/pages/api/skill/[...skillRecordings].ts',
  )
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const route = source.statements.find(ts.isExportAssignment)?.expression
  if (
    !route ||
    !ts.isCallExpression(route) ||
    route.expression.getText(source) !== 'SkillRecordings'
  ) {
    throw new Error(`Expected ${app} to mount the shared route`)
  }
  const [options] = route.arguments
  const config = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find(
      (declaration) =>
        declaration.name.getText(source) === options?.getText(source),
    )?.initializer
  if (!config || !ts.isObjectLiteralExpression(config))
    throw new Error(`No mounted config for ${app}`)
  const flag = config.properties
    .filter(ts.isPropertyAssignment)
    .find(
      (property) => property.name.getText(source) === 'allowAnonymousFeedback',
    )
  expect(flag?.initializer.getText(source) ?? 'false').toBe(String(expected))
})
