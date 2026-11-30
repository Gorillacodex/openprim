/** Test-adapter boundary: raw drivers return rows objects; active Platform transactions return arrays. */
export type QueryRows<Row> = { rows: readonly Row[] } | readonly Row[]

export function queryRows<Row>(result: QueryRows<Row>): readonly Row[] {
  return 'rows' in result ? result.rows : result
}
