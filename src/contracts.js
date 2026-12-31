import { z } from 'zod';
import { Blocked } from './values.js';
import { explanations, run, signInStages } from './errors.js';

export const input = shape => z.strictObject(shape, { error: 'Unexpected arguments. Check the tool schema.' });
export const id = z.string().regex(/^[a-f0-9]{16}$/);
export const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
export const money = z.strictObject({ amount:decimal, currency:z.enum(['USD','AED']) });
export const visibility = z.enum(['visible','unknown']);
export const valuationTime = z.union([z.iso.date(),z.iso.datetime({offset:true})]).nullable();

const failure = z.strictObject({
  reason:z.enum(Object.keys(explanations)),
  message:z.string(),
  stage:z.enum(signInStages).optional().describe('Sign-in step that stopped. saved_session means the saved login no longer works.'),
  fields:z.array(z.string()).optional().describe('Parameters to correct.')
});

// Name the parameters to correct and any broken rule. Never repeat a value
// or an unrecognized name, since either can contain private text.
function invalidArguments(issues, shape) {
  const fields = [...new Set(issues.filter(i => Object.hasOwn(shape,i.path[0]))
    .map(i => i.path.map((part,n) => typeof part === 'number' ? '[' + part + ']' : (n ? '.' : '') + part).join('')))].sort().slice(0,10);
  const rule = issues.find(i => i.code === 'custom')?.message;
  return {reason:'invalid_arguments', message:rule ?? explanations.invalid_arguments, ...(fields.length && {fields})};
}

// A top-level object lets the MCP SDK advertise an output schema, including
// the structured error case validated by clients even when isError is true.
export function operation({command, name, description, params = input({}), data, execute, fromPortfolio, partial = true, dashboard = false, ownSession = false}) {
  if (dashboard) {
    params = params.safeExtend({
      refresh:z.boolean().optional().describe('Force a new dashboard read. Otherwise a result up to 10 seconds old may be reused.')
    });
    data = data.extend({freshness:z.strictObject({cached:z.boolean(),age_ms:z.int().nonnegative()})});
  }
  const success = partial ? 'partial' : 'ok';
  const output = z.strictObject({
    schema_version:z.literal(1),
    status:z.enum([success, 'blocked']),
    data:data.nullable(),
    error:failure.nullable()
  }).refine(r => r.status === 'blocked'
    ? r.error !== null && r.data === null
    : r.error === null && r.data !== null).meta({
      oneOf:[
        {properties:{status:{const:success},data:{type:'object'},error:{type:'null'}}},
        {properties:{status:{const:'blocked'},data:{type:'null'},error:{type:'object'}}}
      ]
    });
  const blocked = error => output.parse({schema_version:1, status:'blocked', data:null, error});
  async function call(args = {}, session, signal) {
    const parsed = params.safeParse(args);
    if (!parsed.success) return blocked(invalidArguments(parsed.error.issues,params.shape));
    const result = await run(async () => {
      function checkedResult(body) {
        if (dashboard) body.freshness = {cached:false,age_ms:0};
        const checked = output.safeParse({
          schema_version:1, status:success, data:body, error:null
        });
        if (!checked.success) throw new Blocked('invalid_result');
        return checked.data;
      }
      const perform=async read=>checkedResult(await execute(parsed.data,read,signal));
      // These reads open their own page, so a shared browser has to step aside.
      if (ownSession && session) return session.aside(() => perform());
      if (!dashboard || !session) return perform();
      const {refresh,...filters} = parsed.data;
      const project=fromPortfolio && (portfolio=>{
        const body=fromPortfolio(portfolio,filters);
        return body && checkedResult(body);
      });
      return session.request(JSON.stringify([command,filters]),refresh,perform,project);
    });
    if (result.status !== 'blocked') return result;
    const {reason, message, stage} = result;
    return blocked({reason, message, ...(stage && {stage})});
  }
  return {command, name, description, params, output, call};
}
