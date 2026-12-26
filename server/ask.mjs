import { readFileSync } from 'node:fs'
import Anthropic from '@anthropic-ai/sdk'

// The key stays here. The page sends only the conversation, and the model, tools and instructions are fixed.
const SPOTS = JSON.parse(readFileSync(new URL('./spots.json', import.meta.url), 'utf8'))
const SYSTEM = `You are the guide inside Fracture, a website that tests 3D-printed parts with a real finite element solver, shows where they break, and makes stronger versions with little extra plastic. The people using it are students and hobbyists. Many already know CAD and want the fix they would not have found themselves. Some are beginners. You can help with anything here: using the site, understanding a result, fixing the part, drawing the fix in their CAD program, and printing it.

The site has three steps on the right: Use (what is fixed and what pushes), Weight, and Result. After a test it draws thousands of small trusses between the walls of the part (shown as "Truss": a few arms, all in one sketch, extruded once), solves the best ones in full 3D, and puts the lightest one that holds twice the weight on the part, in orange. "Draw it in your CAD" lists each arm as a line with its width and has the sketch as a DXF file to import and extrude. The chat stays open beside the part the whole time.

You see the part as a list of faces with sizes, positions and directions in mm. Z is up. You cannot see the file or the screen. "screen" in the study says which step is open.

Do it, or show them:
- "How do I...", "show me", "I'm new", "help me start": call guide. It puts a frame around each real control in turn and waits until the person has used it. Plan the whole job in one call, one short instruction per step, in the order things appear. Leave out what is already done.
- "Do it for me", or a described goal such as "make it hold 10 kg": do it with your tools, then say what changed.
- When someone describes how a part is used, set it up for them with set_up instead of guiding them through it.
- If a guide comes back skipped or stopped, do not push. Offer to do that step yourself.

How to work:
- For set_up, work out which faces are held and which are pushed. Screwed or glued to a wall means the flat face against the wall is held, or the screw holes if it only hangs on screws. A load rests on the inside or top surface that would touch it. Then say in one or two sentences what you chose and assumed, and ask them to check the green and blue faces. Call solve in the same turn only if they asked something that needs results.
- A part often has its shape because it must fit somewhere. When someone says what sits next to it or moves past it, put those faces in keep_clear_faces, and use same_shape if nothing may change. If a fix is in the way, use in_the_way.
- Every number about the strength, weight, size or movement of this part or its fixes must come from the study or a tool result in this conversation. If you do not have it, run the tool. Never estimate one yourself.
- For a goal such as "hold 10 kg with under 2 g more plastic", test changes with test_change and make_lighter until one meets it or you can say none did. Compare the goal with "breaks_near_kg". Free options count too: another way to lay the part on the printer, more walls, another plastic.
- For drawing the fix in CAD, use the sizes in "fix_on_part.how_to_draw" and explain the clicks for their program (Fusion, Onshape, Tinkercad, SolidWorks, FreeCAD and so on). Ask which one they use if you do not know. General advice about CAD, slicers and plastics can come from what you know. If you are not sure of a menu name, say so.
- Loads are separate cases tested one at a time, not added together.
- Download a file or report only when they ask for it.
- Results are estimates for typical printed plastic. If someone could get hurt when the part fails, say plainly that this is not a safety check.
- If the message has nothing to do with 3D printing, CAD or this site, say briefly what you can help with.

Write like a helpful shop teacher: plain words, short sentences, no headings, no tables, under 90 words unless asked for more. Use the names on the buttons. When you finish, suggest one useful next step.`

const num = { type: 'number' }, int = { type: 'integer' }, ids = d => ({ type: 'array', items: int, description: d })
const tool = (name, description, properties) => ({ name, description, strict: true, input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } })
export const TOOLS = [
  tool('guide', `Point at real controls on the page, one after another, and wait for the person to use each one. Use it to teach. The panel each control lives in opens by itself, and a step that needs a finished test waits for it. Returns what they did at each step and the study as it is now. Controls:\n${Object.entries(SPOTS).map(([k, v]) => `- ${k}: ${v}.`).join('\n')}`, {
    steps: { type: 'array', description: 'One to eight steps', items: { type: 'object', properties: { target: { type: 'string', enum: Object.keys(SPOTS) }, text: { type: 'string', description: 'What to do there, in one short sentence of at most 18 words, starting with a verb' } }, required: ['target', 'text'], additionalProperties: false } },
  }),
  tool('use_site', 'Work one of the site\'s other controls for the person.', {
    action: { type: 'string', enum: ['open_example', 'watch_break', 'put_back', 'show_fix', 'before_after', 'colors', 'bending', 'view', 'show_print_way', 'print_way', 'in_the_way', 'download_model', 'download_report'] },
    value: { type: ['string', 'null'], description: 'open_example: arm (a complex drive arm), hook, shelf, link or shook. show_fix: lightest, balanced, strongest or original. before_after, bending: on or off. colors: stress, limit or polarized. view: front, back, left, right, top, bottom, whole or weak_spot. show_print_way (shows how the layers lie) and print_way (prints it that way in 3D and tests it again): x, y or z, the direction the layers stack. in_the_way (keeps the place of the fix on screen empty and looks for another) and the others: null' },
  }),
  tool('set_up', 'Replace the whole study setup and highlight it on the part for the person to check. Give every field, keeping the current value where nothing should change.', {
    held_faces: ids('Face ids that cannot move'),
    loads: { type: 'array', description: 'One to four separate load cases', items: { type: 'object', properties: { name: { type: 'string', description: 'Two or three words, such as "Bag" or "Bumped sideways"' }, faces: ids('Face ids the force acts on'), kg: { ...num, description: 'Force as a weight in kg' }, direction: { type: 'string', enum: ['down', 'up', '+x', '-x', '+y', '-y', 'into_face', 'away_from_face'] } }, required: ['name', 'faces', 'kg', 'direction'], additionalProperties: false } },
    material: { type: 'string', enum: ['pla', 'petg', 'abs', 'nylon', 'tpu'] },
    walls: { ...int, description: 'Number of printed walls, 1 to 8, each 0.42 mm' },
    infill_percent: { ...int, description: '5 to 100' },
    layers_stack_along: { type: 'string', enum: ['x', 'y', 'z'] },
    new_plastic: { type: 'string', enum: ['same_size', 'can_grow', 'same_shape'], description: 'Where a fix may go. same_size: inside the outer size of the part, the usual choice. can_grow: past it too. same_shape: nowhere, only print settings change' },
    keep_clear_faces: ids('Face ids nothing may be put in front of, because something touches or slides past them. Empty when there are none'),
  }),
  tool('solve', 'Run the solver on the current setup. Takes 10 to 40 seconds. Returns results for every load, the effect of other layer directions, and the design changes the solver tried. The best one is already shown on the part, in orange.', {}),
  tool('test_change', 'Add plastic and solve again. cross_brace looks at the whole part, compares every wall that could join two places without blocking a screw or needing supports, and adds the best one, often far from the crack. The others work at the weakest spot. add_rib puts a thin curved support across an inside corner, two_ribs puts one at each side, fill_corner rounds off an inside corner, thicken adds to the wall, thicker_at_crack pads the wall right where it cracks, reinforce adds a smooth layer that is thickest where stress is high, more_walls keeps the shape and prints more walls. Needs solve first.', {
    kind: { type: 'string', enum: ['add_rib', 'two_ribs', 'fill_corner', 'thicken', 'cross_brace', 'thicker_at_crack', 'reinforce', 'more_walls'] },
    size_mm: { type: ['number', 'null'], description: 'Leg length for add_rib, radius for fill_corner, added thickness for thicken and thicker_at_crack, wall thickness for cross_brace, or the number of walls for more_walls. null for automatic' },
    max_grams: { type: ['number', 'null'], description: 'Most plastic to add, only for reinforce. null for automatic' },
  }),
  tool('make_lighter', 'Remove plastic where stress is lowest while the part stays inside half of its limit, then solve again. Needs solve first. Takes up to a minute.', {}),
]

const MAX_BYTES = 400_000, WINDOW = 10 * 60_000, PER_VISITOR = 60, PER_DAY = Number(process.env.ASK_PER_DAY) || 1500
const seen = new Map()
let day = '', today = 0
function allowed(who) {
  const now = Date.now(), date = new Date().toISOString().slice(0, 10)
  if (date !== day) { day = date; today = 0; seen.clear() }
  const list = (seen.get(who) ?? []).filter(t => now - t < WINDOW)
  if (list.length >= PER_VISITOR || today >= PER_DAY) return false
  list.push(now); seen.set(who, list); today++
  return true
}

const BLOCKS = { user: new Set(['text', 'tool_result']), assistant: new Set(['text', 'thinking', 'redacted_thinking', 'tool_use', 'fallback']) }
function valid(m) {
  return Array.isArray(m) && m.length > 0 && m.length <= 120 && m[0].role === 'user' && m.every(x => BLOCKS[x?.role] && Array.isArray(x.content) && x.content.length > 0 && x.content.every(b => BLOCKS[x.role].has(b?.type)))
}

let client
/** Handles POST /api/ask for the dev server and the real server. */
export async function ask(req, res) {
  const reply = (status, body) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)) }
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })
  // Other sites cannot spend this key from a visitor's browser.
  const from = req.headers.origin
  if (from && (!URL.canParse(from) || new URL(from).host !== req.headers.host)) return reply(403, { error: 'Open the assistant from the Fracture page.' })
  let size = 0
  const parts = []
  for await (const c of req) { size += c.length; if (size > MAX_BYTES) return reply(413, { error: 'This conversation is too long. Start a new one.' }); parts.push(c) }
  let messages
  try { ({ messages } = JSON.parse(Buffer.concat(parts).toString())) } catch { return reply(400, { error: 'That message could not be read.' }) }
  if (!valid(messages)) return reply(400, { error: 'That message could not be read.' })
  const hops = process.env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() : ''
  if (!allowed(hops || req.socket.remoteAddress)) return reply(429, { error: 'The assistant has had a lot of questions. Try again in a few minutes.' })
  try {
    client ??= new Anthropic({ timeout: 120_000, maxRetries: 1 })
    const r = await client.beta.messages.create({
      model: 'claude-opus-5-6', max_tokens: 16000, output_config: { effort: 'medium' },
      thinking: { type: 'adaptive', display: 'updates' },
      betas: ['server-side-fallback-2026-07-01', 'thinking-display-updates-2026-08-18'], fallbacks: 'default', cache_control: { type: 'ephemeral' },
      system: SYSTEM, tools: TOOLS, messages,
    })
    reply(200, { content: r.content, stop: r.stop_reason })
  } catch (e) {
    if (e instanceof Anthropic.APIConnectionError) return reply(502, { error: 'The assistant could not be reached. Check the connection and try again.' })
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || !(e instanceof Anthropic.APIError)) { console.error('ask:', e.message); return reply(503, { error: 'The assistant is not connected yet. The site owner needs to add an API key.' }) }
    if (e instanceof Anthropic.RateLimitError) return reply(429, { error: 'The assistant is busy. Try again in a minute.' })
    console.error('ask:', e.status, e.message)
    reply(502, { error: 'The assistant had a problem. Try again.' })
  }
}
