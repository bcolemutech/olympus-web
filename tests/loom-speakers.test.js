'use strict';

/**
 * Speaking portraits on the server (planning/portraits-and-tokens.md §4.5,
 * PT3; L-731 / #937): functions/loom-turn/speakers.js, and NARRATE marking
 * who speaks (functions/loom-turn/narrate.js), with the model stubbed:
 *
 *   - spans for present characters are kept, found from the words the model
 *     gives, taking in the line's quote marks;
 *   - spans for anyone absent, words not in the narration, overlaps, and
 *     spans with bad bounds are dropped; a turn with no speech has none;
 *   - spans move with their words when the rules' lines go before them;
 *   - the one talked to is a speech verb's target, when present;
 *   - the turn record keeps spans that fit its narration only.
 *
 * No emulator needed. Run: cd tests && npx jest loom-speakers.test --verbose
 */

const mockCallGemini = jest.fn();
jest.mock('../functions/gemini', () => ({
  callGemini: (...args) => mockCallGemini(...args),
}));
jest.mock('../functions/loom-turn/retrieval', () => ({
  retrieveContextForEntities: async () => [],
}));

const speakers = require('../functions/loom-turn/speakers');
const { narrateResolution, presentCharacters } = require('../functions/loom-turn/narrate');
const { makeTurn, validateTurn } = require('../functions/loom-models');
const { COAST } = require('./helpers/coast');

const LINE =
  'Orla leans across the table. "Welcome, traveller," she says. Behind her the guard ' +
  'growls, "Move along." Somebody laughs.';
const said = (text, span) => text.slice(span.from, span.to);

beforeEach(() => mockCallGemini.mockReset());

describe('spansOf: the model’s speech as spans of its narration', () => {
  it('keeps lines for present characters, with their quote marks', () => {
    const spans = speakers.spansOf(
      LINE,
      [
        { characterId: 'orla', words: 'Welcome, traveller' },
        { characterId: 'guard', words: '"Move along."' },
      ],
      ['orla', 'guard']
    );
    expect(spans.map((s) => [s.characterId, said(LINE, s)])).toEqual([
      ['orla', '"Welcome, traveller,"'],
      ['guard', '"Move along."'],
    ]);
  });

  it('drops a line given to someone not present', () => {
    const spans = speakers.spansOf(
      LINE,
      [
        { characterId: 'orla', words: 'Welcome, traveller,' },
        { characterId: 'ghost', words: 'Move along.' },
      ],
      ['orla']
    );
    expect(spans.map((s) => s.characterId)).toEqual(['orla']);
  });

  it('drops words that aren’t in the narration, and anything malformed', () => {
    const spans = speakers.spansOf(
      LINE,
      [
        { characterId: 'orla', words: 'Good morrow, friend.' },
        { characterId: 'orla', words: '' },
        { characterId: 'orla', words: 7 },
        { characterId: 'orla' },
        'Move along.',
        null,
        { characterId: 'guard', words: 'move along.' }, // case aside, it is there
      ],
      ['orla', 'guard']
    );
    expect(spans.map((s) => [s.characterId, said(LINE, s)])).toEqual([['guard', '"Move along."']]);
  });

  it('drops a span that overlaps one kept, and keeps them in order', () => {
    const spans = speakers.spansOf(
      LINE,
      [
        { characterId: 'guard', words: 'Move along.' },
        { characterId: 'orla', words: 'Welcome, traveller,' },
        { characterId: 'guard', words: 'traveller' },
      ],
      ['orla', 'guard']
    );
    expect(spans.map((s) => s.characterId)).toEqual(['orla', 'guard']);
  });

  it('finds a line said twice at its next use', () => {
    const text = '"Halt!" cries one. "Halt!" cries the other.';
    const spans = speakers.spansOf(
      text,
      [
        { characterId: 'a', words: 'Halt!' },
        { characterId: 'b', words: 'Halt!' },
      ],
      ['a', 'b']
    );
    expect(spans).toEqual([
      { characterId: 'a', from: 0, to: 7 },
      { characterId: 'b', from: 19, to: 26 },
    ]);
  });

  it('has none for a turn with no speech', () => {
    expect(speakers.spansOf(LINE, [], ['orla'])).toEqual([]);
    expect(speakers.spansOf(LINE, undefined, ['orla'])).toEqual([]);
    expect(speakers.spansOf('', [{ characterId: 'orla', words: 'Hi there' }], ['orla'])).toEqual(
      []
    );
  });

  it('keeps at most 12', () => {
    const text = Array.from({ length: 20 }, (_, i) => `"Line ${i}."`).join(' ');
    const speech = Array.from({ length: 20 }, (_, i) => ({
      characterId: 'a',
      words: `Line ${i}.`,
    }));
    expect(speakers.spansOf(text, speech, ['a'])).toHaveLength(speakers.MAX_SPANS);
  });
});

describe('checkedSpans: spans with bad bounds are dropped', () => {
  it('keeps whole offsets inside the narration, from before to, not overlapping', () => {
    const text = 'abcdefghij';
    expect(
      speakers.checkedSpans(text, [
        { characterId: 'a', from: 0, to: 3, extra: 'gone' },
        { characterId: 'b', from: 2, to: 5 }, // overlaps a
        { characterId: 'c', from: 5, to: 11 }, // runs past the end
        { characterId: 'd', from: -1, to: 2 },
        { characterId: 'e', from: 6, to: 6 },
        { characterId: 'f', from: 1.5, to: 4 },
        { characterId: '', from: 6, to: 8 },
        { characterId: 'g', from: 6, to: 10 },
      ])
    ).toEqual([
      { characterId: 'a', from: 0, to: 3 },
      { characterId: 'g', from: 6, to: 10 },
    ]);
    expect(speakers.checkedSpans(text, 'nope')).toEqual([]);
    expect(speakers.checkedSpans(text, undefined)).toEqual([]);
  });
});

describe('withNarration: spans move with their words', () => {
  it('follows rules’ lines put before the narration', () => {
    const spans = speakers.spansOf(
      LINE,
      [{ characterId: 'guard', words: 'Move along.' }],
      ['guard']
    );
    const answer = { narration: LINE, speakers: [{ ...spans[0], name: 'Guard' }], other: 1 };
    const out = speakers.withNarration(answer, 'You step through the gate. ' + LINE);
    expect(out.other).toBe(1);
    expect(out.speakers).toHaveLength(1);
    expect(out.speakers[0].name).toBe('Guard');
    expect(said(out.narration, out.speakers[0])).toBe('"Move along."');
  });

  it('drops spans whose words are gone, and leaves an answer without any alone', () => {
    const spans = [{ characterId: 'guard', from: 0, to: 5 }];
    const gone = speakers.withNarration({ narration: 'Halt! Who goes?', speakers: spans }, 'Hm.');
    expect(gone).toEqual({ narration: 'Hm.' });
    expect(speakers.withNarration({ narration: 'x' }, 'y')).toEqual({ narration: 'y' });
  });
});

describe('talkingTo: whom the player talks to', () => {
  it('is a speech verb’s first present target', () => {
    const present = ['orla', 'guard'];
    expect(speakers.talkingTo({ verb: 'talk', targets: ['orla'] }, present)).toBe('orla');
    expect(speakers.talkingTo({ verb: 'ask_about', targets: ['rumours', 'guard'] }, present)).toBe(
      'guard'
    );
    expect(speakers.talkingTo({ verb: 'Persuade', targets: ['guard'] }, present)).toBe('guard');
    expect(speakers.talkingTo({ verb: 'report_to', targets: ['guard'] }, present)).toBe('guard');
  });

  it('is nobody for another verb, or someone absent', () => {
    expect(speakers.talkingTo({ verb: 'attack', targets: ['orla'] }, ['orla'])).toBeNull();
    expect(speakers.talkingTo({ verb: 'talk', targets: ['ghost'] }, ['orla'])).toBeNull();
    expect(speakers.talkingTo({ verb: 'talk', targets: [] }, ['orla'])).toBeNull();
    expect(speakers.talkingTo(null, ['orla'])).toBeNull();
  });
});

describe('forPage: speakers as the page is sent them', () => {
  const world = {
    characters: {
      orla: {
        id: 'orla',
        name: 'Orla',
        token: { imageId: 'img_1', link: 'https://x/orla.png', crop: { x: 0.5, y: 0.2 } },
      },
      'fig-bandit': { id: 'fig-bandit', name: 'Bandit', statBlock: 'bandit' },
      tam: { id: 'tam', name: 'Old Tam' },
    },
    statBlocks: { bandit: { token: { imageId: 'img_2', link: 'https://x/bandit.png' } } },
  };

  it('adds each name and token picture (the character’s, else their stat block’s)', () => {
    const page = speakers.forPage(world, [
      { characterId: 'orla', from: 0, to: 4 },
      { characterId: 'fig-bandit', from: 5, to: 9 },
      { characterId: 'tam', from: 10, to: 12 },
      { characterId: 'nobody', from: 13, to: 15 },
    ]);
    expect(page).toEqual([
      {
        characterId: 'orla',
        name: 'Orla',
        token: { link: 'https://x/orla.png', crop: { x: 0.5, y: 0.2, zoom: 1 } },
        from: 0,
        to: 4,
      },
      {
        characterId: 'fig-bandit',
        name: 'Bandit',
        token: { link: 'https://x/bandit.png', crop: { x: 0.5, y: 0.5, zoom: 1 } },
        from: 5,
        to: 9,
      },
      { characterId: 'tam', name: 'Old Tam', from: 10, to: 12 },
    ]);
  });
});

describe('the turn record', () => {
  const base = {
    index: 1,
    actionText: 'talk to Orla',
    proposedAction: { verb: 'talk', targets: ['orla'], params: {} },
    narration: '"Hello," says Orla.',
  };

  it('keeps spans and the one talked to, and leaves them out when there are none', () => {
    const turn = makeTurn({
      ...base,
      speakers: [{ characterId: 'orla', from: 0, to: 8 }],
      talkingTo: 'orla',
    });
    expect(turn.speakers).toEqual([{ characterId: 'orla', from: 0, to: 8 }]);
    expect(turn.talkingTo).toBe('orla');
    const plain = makeTurn({ ...base, speakers: [] });
    expect(plain).not.toHaveProperty('speakers');
    expect(plain).not.toHaveProperty('talkingTo');
  });

  it('refuses spans that don’t fit its narration', () => {
    const bad = validateTurn({
      ...makeTurn(base),
      speakers: [{ characterId: 'orla', from: 0, to: 99 }],
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors.join(' ')).toMatch(/speakers/);
  });
});

describe('NARRATE marks speakers', () => {
  const params = (overrides) => ({
    actionText: 'talk to the captain',
    proposedAction: { verb: 'talk', targets: ['captain-orla-vance'], params: {} },
    resolution: { outcome: 'success', mutations: [], constraints: [] },
    canonWorld: COAST,
    save: { location: 'widows-reach', recentSummary: '' },
    worldState: {},
    saveRef: {},
    ...overrides,
  });
  const NARRATION = 'Orla looks up from her charts. "Sit, if you’re buying," she says.';

  it('tells the model who can speak, and asks for their lines', async () => {
    mockCallGemini.mockResolvedValueOnce({ narration: NARRATION });
    await narrateResolution(params());
    const { systemInstruction, userMessage } = mockCallGemini.mock.calls[0][0];
    expect(systemInstruction).toMatch(/"speech": \[\{ "characterId": string, "words": string \}\]/);
    expect(userMessage).toContain('WHO CAN SPEAK');
    expect(userMessage).toContain(
      '- captain-orla-vance: ' + COAST.characters['captain-orla-vance'].name
    );
    // Somebody elsewhere is not on the list.
    expect(userMessage).not.toMatch(/- commandant-de-alva:/);
  });

  it('keeps spans for present characters and drops the rest', async () => {
    mockCallGemini.mockResolvedValueOnce({
      narration: NARRATION + ' "Get out," mutters a voice from Fort Augustine.',
      speech: [
        { characterId: 'captain-orla-vance', words: 'Sit, if you’re buying,' },
        { characterId: 'commandant-de-alva', words: 'Get out,' },
      ],
    });
    const told = await narrateResolution(params());
    expect(told.speakers).toHaveLength(1);
    expect(told.speakers[0].characterId).toBe('captain-orla-vance');
    expect(told.narration.slice(told.speakers[0].from, told.speakers[0].to)).toBe(
      '"Sit, if you’re buying,"'
    );
    expect(told.talkingTo).toBe('captain-orla-vance');
  });

  it('has no speakers for a turn with no speech, nor anyone talked to on a look', async () => {
    mockCallGemini.mockResolvedValueOnce({ narration: 'The tavern is quiet.' });
    const told = await narrateResolution(
      params({
        actionText: 'look around',
        proposedAction: { verb: 'look', targets: [], params: {} },
      })
    );
    expect(told.speakers).toEqual([]);
    expect(told).not.toHaveProperty('talkingTo');
  });

  it('without the model: no speakers, but the one talked to still shows', async () => {
    mockCallGemini.mockRejectedValueOnce(new Error('down'));
    const told = await narrateResolution(params());
    expect(told.speakers).toEqual([]);
    expect(told.talkingTo).toBe('captain-orla-vance');
  });

  // #1146: asked for a reward, the captain only looked back at the player.
  it('tells the model the one spoken to answers, and in the last words it reads', async () => {
    mockCallGemini.mockResolvedValue({ narration: NARRATION });
    const section = async (overrides) => {
      mockCallGemini.mockClear();
      await narrateResolution(params(overrides));
      return mockCallGemini.mock.calls[0][0].userMessage.split('\n\n').pop();
    };
    const asked = await section({
      actionText: 'to the captain: the ambush is cleared. Is there a reward?',
      proposedAction: { verb: 'ask', targets: ['captain-orla-vance'], params: {} },
    });
    const { name } = COAST.characters['captain-orla-vance'];
    expect(asked).toContain(`THE PLAYER IS SPEAKING TO ${name} (captain-orla-vance).`);
    expect(asked).toMatch(/answers in this narration, out loud/);
    expect(asked).toMatch(/Never end on a look, a nod or a silence/);

    const not = 'THE PLAYER IS SPEAKING TO';
    // Not for looking at them, for someone absent, or for what didn't happen.
    expect(
      await section({ proposedAction: { verb: 'look', targets: ['captain-orla-vance'] } })
    ).not.toContain(not);
    expect(
      await section({ proposedAction: { verb: 'ask', targets: ['commandant-nobody'] } })
    ).not.toContain(not);
    expect(
      await section({ resolution: { outcome: 'blocked', mutations: [], constraints: ['No.'] } })
    ).not.toContain(not);
  });

  it('counts the scene’s characters as present, not places or factions', () => {
    const present = presentCharacters(
      COAST,
      ['captain-orla-vance', 'pirate-brethren', 'widows-reach'],
      { location: 'widows-reach' },
      null
    );
    expect(present).toEqual(['captain-orla-vance']);
  });
});
