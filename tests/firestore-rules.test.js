'use strict';

const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { readFileSync } = require('fs');
const { resolve } = require('path');
const {
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  collection,
  query,
  where,
  serverTimestamp,
} = require('firebase/firestore');

const RULES_PATH = resolve(__dirname, '../firestore.rules');
const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-olympus-rules-test';

// Seed data: a recipe category that passes validRecipe()'s category checks
const TEST_CATEGORY_ID = 'cat-classic';
const TEST_CATEGORY_DATA = {
  name: 'Classic Cocktails',
  type: 'recipe',
  sortOrder: 1,
  subcategories: ['classic', 'modern'],
};

// Auth token that satisfies hasApp('symposium')
const SYMPOSIUM_TOKEN = { apps: ['symposium'] };

// ── Helpers ──────────────────────────────────────────────────────────────────

// Returns a minimal valid recipe using only linked (id-based) ingredient refs.
// Timestamps must be filled in by the caller (serverTimestamp() for creates).
function makeLinkedRecipe(overrides) {
  var base = {
    name: 'Test Recipe',
    category: TEST_CATEGORY_ID,
    subcategory: 'classic',
    tags: [],
    description: 'A test description.',
    instructions: 'Stir and strain.',
    ingredients: [{ id: 'ing-001', amount: '2', unit: 'oz', optional: false }],
    equipment: [{ id: 'equip-001' }],
    garnish: '',
    glassware: 'Coupe',
    servings: 1,
    canMake: true,
    favorite: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  return Object.assign({}, base, overrides || {});
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('symposium_recipes — Firestore Security Rules', function () {
  var testEnv;
  var authedDb;

  beforeAll(async function () {
    var firestoreConfig = {
      rules: readFileSync(RULES_PATH, 'utf8'),
    };

    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      var host = parts[0];
      var portString = parts[1];
      if (host) {
        firestoreConfig.host = host;
      }
      if (portString) {
        var parsedPort = parseInt(portString, 10);
        if (!isNaN(parsedPort)) {
          firestoreConfig.port = parsedPort;
        }
      }
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });

    // Seed the category document (bypass rules)
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(
        doc(ctx.firestore(), 'symposium_categories', TEST_CATEGORY_ID),
        TEST_CATEGORY_DATA
      );
    });

    authedDb = testEnv.authenticatedContext('user-001', SYMPOSIUM_TOKEN).firestore();
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  afterEach(async function () {
    await testEnv.clearFirestore();
    // Re-seed the category after each clearFirestore()
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(
        doc(ctx.firestore(), 'symposium_categories', TEST_CATEGORY_ID),
        TEST_CATEGORY_DATA
      );
    });
  });

  // ── 1. Read access ──────────────────────────────────────────────────────────

  describe('read access', function () {
    it('allows read for authenticated symposium user', async function () {
      await assertSucceeds(getDoc(doc(authedDb, 'symposium_recipes', 'r-read-test')));
    });

    it('denies read for unauthenticated user', async function () {
      var unauthDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(unauthDb, 'symposium_recipes', 'r-read-test')));
    });

    it('denies read for user without symposium app claim', async function () {
      var wrongDb = testEnv.authenticatedContext('user-002', { apps: ['other-app'] }).firestore();
      await assertFails(getDoc(doc(wrongDb, 'symposium_recipes', 'r-read-test')));
    });
  });

  // ── 2. Backward compatibility: linked-format ingredients ───────────────────

  describe('backward compatibility — linked-format ingredients', function () {
    it('allows create with id-based ingredient refs (no pendingCount)', async function () {
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_recipes', 'r-linked-1'), makeLinkedRecipe())
      );
    });

    it('allows create with multiple id-based equipment refs', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-linked-equip'),
          makeLinkedRecipe({ equipment: [{ id: 'equip-001' }, { id: 'equip-002' }] })
        )
      );
    });

    it('allows create with empty equipment array', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-no-equip'),
          makeLinkedRecipe({ equipment: [] })
        )
      );
    });

    it('allows update preserving createdAt', async function () {
      // First create
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_recipes', 'r-update-test'), {
          name: 'Test Recipe',
          category: TEST_CATEGORY_ID,
          subcategory: 'classic',
          tags: [],
          description: 'A test description.',
          instructions: 'Stir and strain.',
          ingredients: [{ id: 'ing-001', amount: '2', unit: 'oz', optional: false }],
          equipment: [],
          garnish: '',
          glassware: 'Coupe',
          servings: 1,
          canMake: true,
          favorite: false,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      // Now update via authed context — createdAt must match stored value
      var updateData = makeLinkedRecipe({
        createdAt: new Date('2024-01-01'),
        updatedAt: serverTimestamp(),
      });
      await assertSucceeds(setDoc(doc(authedDb, 'symposium_recipes', 'r-update-test'), updateData));
    });
  });

  // ── 3. Pending ingredient entries ──────────────────────────────────────────

  describe('pending ingredient entries', function () {
    it('allows create with a single pending ingredient', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pending-ing'),
          makeLinkedRecipe({
            ingredients: [
              {
                name: 'Obscure Bitters',
                amount: '2',
                unit: 'dash',
                optional: false,
                pending: true,
              },
            ],
          })
        )
      );
    });

    it('allows create with a pending optional ingredient', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pending-optional'),
          makeLinkedRecipe({
            ingredients: [
              { name: 'Rare Syrup', amount: '0.5', unit: 'oz', optional: true, pending: true },
            ],
          })
        )
      );
    });
  });

  // ── 4. Mixed linked + pending ingredients ──────────────────────────────────

  describe('mixed linked + pending ingredients', function () {
    it('allows create with pending at [0], linked at [1]', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-mixed-pending-first'),
          makeLinkedRecipe({
            ingredients: [
              { name: 'New Spirit', amount: '1.5', unit: 'oz', optional: false, pending: true },
              { id: 'ing-001', amount: '0.75', unit: 'oz', optional: false },
            ],
          })
        )
      );
    });

    it('allows create with linked at [0], pending at [1]', async function () {
      // [0] is spot-checked (linked, valid); [1] is pending (not checked by rules — see note below)
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-mixed-linked-first'),
          makeLinkedRecipe({
            ingredients: [
              { id: 'ing-001', amount: '2', unit: 'oz', optional: false },
              { name: 'New Spirit', amount: '1', unit: 'oz', optional: false, pending: true },
            ],
          })
        )
      );
    });
  });

  // ── 5. pendingCount field ──────────────────────────────────────────────────

  describe('pendingCount field', function () {
    it('allows create without pendingCount (backward compat)', async function () {
      var data = makeLinkedRecipe();
      delete data.pendingCount;
      await assertSucceeds(setDoc(doc(authedDb, 'symposium_recipes', 'r-no-pcount'), data));
    });

    it('allows create with pendingCount = 0', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pcount-0'),
          makeLinkedRecipe({ pendingCount: 0 })
        )
      );
    });

    it('allows create with pendingCount = 3', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pcount-3'),
          makeLinkedRecipe({
            pendingCount: 3,
            ingredients: [
              { name: 'Spirit A', amount: '1', unit: 'oz', optional: false, pending: true },
            ],
          })
        )
      );
    });

    it('rejects pendingCount as a negative integer', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pcount-neg'),
          makeLinkedRecipe({ pendingCount: -1 })
        )
      );
    });

    it('rejects pendingCount as a float', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pcount-float'),
          makeLinkedRecipe({ pendingCount: 1.5 })
        )
      );
    });

    it('rejects pendingCount as a string', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pcount-string'),
          makeLinkedRecipe({ pendingCount: '2' })
        )
      );
    });
  });

  // ── 6. Malformed entries — rules enforcement boundary ─────────────────────

  describe('malformed entries — rules enforcement boundary', function () {
    // NOTE: Firestore Security Rules cannot iterate variable-length lists.
    // Only ingredients[0] and equipment[0] are spot-checked by the rules.
    // Malformed entries at index >= 1 are NOT rejected by rules.
    // Frontend validation in _validateForm() is the primary defence.

    it('rejects pending ingredient at [0] missing name field', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-malformed-no-name'),
          makeLinkedRecipe({
            ingredients: [{ pending: true, amount: '1', unit: 'oz', optional: false }],
          })
        )
      );
    });

    it('rejects pending ingredient at [0] with name as a number', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-malformed-name-type'),
          makeLinkedRecipe({
            ingredients: [{ name: 42, amount: '1', unit: 'oz', optional: false, pending: true }],
          })
        )
      );
    });

    it('rejects linked ingredient at [0] missing id field', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-malformed-linked-no-id'),
          makeLinkedRecipe({
            ingredients: [{ amount: '2', unit: 'oz', optional: false }],
          })
        )
      );
    });

    it('documents: malformed entry at [1] is NOT rejected by rules (rules limitation)', async function () {
      // This test explicitly documents the enforcement gap.
      // A valid entry at [0] passes the spot-check; the malformed entry at
      // [1] is not examined. Frontend validation must catch this case.
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-malformed-index-1'),
          makeLinkedRecipe({
            ingredients: [
              { id: 'ing-001', amount: '2', unit: 'oz', optional: false }, // [0] valid
              { pending: true }, // [1] malformed — NOT checked by rules
            ],
          })
        )
      );
    });
  });

  // ── 7. Equipment dual format ───────────────────────────────────────────────

  describe('equipment dual format', function () {
    it('allows pending equipment entry at [0]', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-pending-equip'),
          makeLinkedRecipe({ equipment: [{ name: 'Fancy Muddler', pending: true }] })
        )
      );
    });

    it('rejects pending equipment at [0] missing name', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-malformed-equip'),
          makeLinkedRecipe({ equipment: [{ pending: true }] })
        )
      );
    });

    it('allows mixed linked and pending equipment (pending at [0])', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-mixed-equip'),
          makeLinkedRecipe({
            equipment: [{ name: 'New Strainer', pending: true }, { id: 'equip-001' }],
          })
        )
      );
    });
  });

  // ── 8. Unknown / disallowed top-level fields ───────────────────────────────

  describe('unknown fields', function () {
    it('rejects a recipe with an unknown top-level field', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_recipes', 'r-unknown-field'),
          makeLinkedRecipe({ unexpectedField: 'surprise' })
        )
      );
    });

    it('rejects a recipe missing required field (instructions)', async function () {
      var data = makeLinkedRecipe();
      delete data.instructions;
      await assertFails(setDoc(doc(authedDb, 'symposium_recipes', 'r-missing-field'), data));
    });
  });
});

// ── symposium_shopping_list — Firestore Security Rules ────────────────────────

function makeShoppingItem(overrides) {
  var base = {
    name: 'Buffalo Trace',
    quantity: 1,
    unit: 'bottle',
    category: 'spirits',
    checked: false,
    addedFrom: 'manual',
    ingredientId: null,
    sourceRecipeId: null,
    notes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  return Object.assign({}, base, overrides || {});
}

describe('symposium_shopping_list — Firestore Security Rules', function () {
  var testEnv;
  var authedDb;

  beforeAll(async function () {
    var firestoreConfig = {
      rules: readFileSync(RULES_PATH, 'utf8'),
    };

    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      var host = parts[0];
      var portString = parts[1];
      if (host) {
        firestoreConfig.host = host;
      }
      if (portString) {
        var parsedPort = parseInt(portString, 10);
        if (!isNaN(parsedPort)) {
          firestoreConfig.port = parsedPort;
        }
      }
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });

    authedDb = testEnv.authenticatedContext('user-001', SYMPOSIUM_TOKEN).firestore();
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  afterEach(async function () {
    await testEnv.clearFirestore();
  });

  // ── 1. Read access ────────────────────────────────────────────────────────

  describe('read access', function () {
    it('allows read for authenticated symposium user', async function () {
      await assertSucceeds(getDoc(doc(authedDb, 'symposium_shopping_list', 'item-read-test')));
    });

    it('denies read for unauthenticated user', async function () {
      var unauthDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(unauthDb, 'symposium_shopping_list', 'item-read-test')));
    });

    it('denies read for user without symposium app claim', async function () {
      var wrongDb = testEnv.authenticatedContext('user-002', { apps: ['other-app'] }).firestore();
      await assertFails(getDoc(doc(wrongDb, 'symposium_shopping_list', 'item-read-test')));
    });
  });

  // ── 2. Valid creates ──────────────────────────────────────────────────────

  describe('valid creates', function () {
    it('allows create of a freeform item (ingredientId null)', async function () {
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_shopping_list', 'item-freeform'), makeShoppingItem())
      );
    });

    it('allows create of a linked item (ingredientId set)', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-linked'),
          makeShoppingItem({ ingredientId: 'ing-001' })
        )
      );
    });

    it('allows create of a checked item', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-checked'),
          makeShoppingItem({ checked: true })
        )
      );
    });

    it('allows create with addedFrom auto-suggest', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-autosuggest'),
          makeShoppingItem({ addedFrom: 'auto-suggest' })
        )
      );
    });

    it('allows create with addedFrom recipe and sourceRecipeId set', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-from-recipe'),
          makeShoppingItem({ addedFrom: 'recipe', sourceRecipeId: 'recipe-001' })
        )
      );
    });

    it('allows create with non-empty notes', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-with-notes'),
          makeShoppingItem({ notes: 'Prefer small-batch if available' })
        )
      );
    });

    it('allows create with quantity 0', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-qty-0'),
          makeShoppingItem({ quantity: 0 })
        )
      );
    });
  });

  // ── 3. Valid updates ──────────────────────────────────────────────────────

  describe('valid updates', function () {
    it('allows update to toggle checked state', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_shopping_list', 'item-toggle'), {
          name: 'Lime Juice',
          quantity: 2,
          unit: 'oz',
          category: 'citrus',
          checked: false,
          addedFrom: 'manual',
          ingredientId: null,
          sourceRecipeId: null,
          notes: '',
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      var updateData = makeShoppingItem({
        name: 'Lime Juice',
        quantity: 2,
        unit: 'oz',
        category: 'citrus',
        checked: true,
        createdAt: new Date('2024-01-01'),
        updatedAt: serverTimestamp(),
      });
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_shopping_list', 'item-toggle'), updateData)
      );
    });

    it('rejects update that changes createdAt', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_shopping_list', 'item-immutable-cat'), {
          name: 'Angostura',
          quantity: 1,
          unit: 'bottle',
          category: 'bitters',
          checked: false,
          addedFrom: 'manual',
          ingredientId: null,
          sourceRecipeId: null,
          notes: '',
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      var updateData = makeShoppingItem({
        name: 'Angostura',
        category: 'bitters',
        createdAt: new Date('2025-06-01'), // changed!
        updatedAt: serverTimestamp(),
      });
      await assertFails(
        setDoc(doc(authedDb, 'symposium_shopping_list', 'item-immutable-cat'), updateData)
      );
    });
  });

  // ── 4. Delete ─────────────────────────────────────────────────────────────

  describe('delete', function () {
    const { deleteDoc } = require('firebase/firestore');

    it('allows delete by authenticated symposium user', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_shopping_list', 'item-to-delete'), {
          name: 'Delete Me',
          quantity: 1,
          unit: 'each',
          category: 'misc',
          checked: false,
          addedFrom: 'manual',
          ingredientId: null,
          sourceRecipeId: null,
          notes: '',
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      await assertSucceeds(deleteDoc(doc(authedDb, 'symposium_shopping_list', 'item-to-delete')));
    });
  });

  // ── 5. Rejection cases ────────────────────────────────────────────────────

  describe('rejection cases', function () {
    it('rejects create with missing required field (name)', async function () {
      var data = makeShoppingItem();
      delete data.name;
      await assertFails(setDoc(doc(authedDb, 'symposium_shopping_list', 'item-no-name'), data));
    });

    it('rejects create with missing required field (checked)', async function () {
      var data = makeShoppingItem();
      delete data.checked;
      await assertFails(setDoc(doc(authedDb, 'symposium_shopping_list', 'item-no-checked'), data));
    });

    it('rejects create with quantity as string', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-qty-string'),
          makeShoppingItem({ quantity: '2' })
        )
      );
    });

    it('rejects create with empty name', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-empty-name'),
          makeShoppingItem({ name: '' })
        )
      );
    });

    it('rejects create with invalid addedFrom value', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-bad-source'),
          makeShoppingItem({ addedFrom: 'imported' })
        )
      );
    });

    it('rejects create with unknown extra field', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-extra-field'),
          makeShoppingItem({ unexpectedField: 'surprise' })
        )
      );
    });

    it('rejects create with name exceeding 200 characters', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-long-name'),
          makeShoppingItem({ name: 'A'.repeat(201) })
        )
      );
    });

    it('rejects create with checked as string', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-checked-string'),
          makeShoppingItem({ checked: 'true' })
        )
      );
    });

    it('rejects create with negative quantity', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_shopping_list', 'item-negative-qty'),
          makeShoppingItem({ quantity: -1 })
        )
      );
    });
  });
});

// ── symposium_ingredients — Firestore Security Rules ─────────────────────────

function makeIngredient(overrides) {
  var base = {
    name: 'Buffalo Trace',
    category: TEST_CATEGORY_ID,
    subcategory: 'bourbon',
    tags: ['whiskey', 'american'],
    unit: 'oz',
    type: 'consumable',
    inStock: false,
    quantity: 0,
    trackingType: 'volume',
    restockUnit: 'bottle',
    stock: 0,
    bottleSize: 750,
    bottleSizeUnit: 'ml',
    notes: '',
    shoppingListDefault: true,
    lowStockThreshold: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  return Object.assign({}, base, overrides || {});
}

describe('symposium_ingredients — Firestore Security Rules', function () {
  var testEnv;
  var authedDb;

  beforeAll(async function () {
    var firestoreConfig = {
      rules: readFileSync(RULES_PATH, 'utf8'),
    };

    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      var host = parts[0];
      var portString = parts[1];
      if (host) {
        firestoreConfig.host = host;
      }
      if (portString) {
        var parsedPort = parseInt(portString, 10);
        if (!isNaN(parsedPort)) {
          firestoreConfig.port = parsedPort;
        }
      }
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });

    // Seed the category document (bypass rules)
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(
        doc(ctx.firestore(), 'symposium_categories', TEST_CATEGORY_ID),
        TEST_CATEGORY_DATA
      );
    });

    authedDb = testEnv.authenticatedContext('user-001', SYMPOSIUM_TOKEN).firestore();
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  afterEach(async function () {
    await testEnv.clearFirestore();
    // Re-seed the category after each clearFirestore()
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(
        doc(ctx.firestore(), 'symposium_categories', TEST_CATEGORY_ID),
        TEST_CATEGORY_DATA
      );
    });
  });

  // ── 1. Valid creates ──────────────────────────────────────────────────────

  describe('valid creates', function () {
    it('allows create of a valid volume-tracked ingredient', async function () {
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_ingredients', 'ing-001'), makeIngredient())
      );
    });

    it('allows create of a valid quantity-tracked ingredient', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_ingredients', 'ing-qty'),
          makeIngredient({
            unit: 'each',
            trackingType: 'quantity',
            restockUnit: 'each',
            bottleSize: 0,
          })
        )
      );
    });

    it('allows create with openBottleLevel set to a valid level', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_ingredients', 'ing-with-level'),
          makeIngredient({ openBottleLevel: 'half', stock: 1, inStock: true })
        )
      );
    });
  });

  // ── 2. Brand field — intake flow ──────────────────────────────────────────

  describe('brand field (stock intake)', function () {
    it('allows update with a valid brand string', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_ingredients', 'ing-brand-test'), {
          name: 'Bourbon',
          category: TEST_CATEGORY_ID,
          subcategory: 'bourbon',
          tags: [],
          unit: 'oz',
          type: 'consumable',
          inStock: false,
          quantity: 0,
          trackingType: 'volume',
          restockUnit: 'bottle',
          stock: 0,
          bottleSize: 750,
          bottleSizeUnit: 'ml',
          notes: '',
          shoppingListDefault: false,
          lowStockThreshold: 1,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      await assertSucceeds(
        updateDoc(doc(authedDb, 'symposium_ingredients', 'ing-brand-test'), {
          stock: 1,
          inStock: true,
          openBottleLevel: 'full',
          brand: 'Buffalo Trace',
          updatedAt: serverTimestamp(),
        })
      );
    });

    it('allows update without brand (backward compatible)', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_ingredients', 'ing-no-brand'), {
          name: 'Simple Syrup',
          category: TEST_CATEGORY_ID,
          subcategory: 'bourbon',
          tags: [],
          unit: 'oz',
          type: 'consumable',
          inStock: false,
          quantity: 0,
          trackingType: 'volume',
          restockUnit: 'bottle',
          stock: 0,
          bottleSize: 750,
          bottleSizeUnit: 'ml',
          notes: '',
          shoppingListDefault: false,
          lowStockThreshold: 0,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      await assertSucceeds(
        updateDoc(doc(authedDb, 'symposium_ingredients', 'ing-no-brand'), {
          stock: 2,
          inStock: true,
          updatedAt: serverTimestamp(),
        })
      );
    });

    it('rejects update with brand exceeding 200 characters', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_ingredients', 'ing-brand-long'), {
          name: 'Whiskey',
          category: TEST_CATEGORY_ID,
          subcategory: 'bourbon',
          tags: [],
          unit: 'oz',
          type: 'consumable',
          inStock: false,
          quantity: 0,
          trackingType: 'volume',
          restockUnit: 'bottle',
          stock: 0,
          bottleSize: 750,
          bottleSizeUnit: 'ml',
          notes: '',
          shoppingListDefault: false,
          lowStockThreshold: 0,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      await assertFails(
        updateDoc(doc(authedDb, 'symposium_ingredients', 'ing-brand-long'), {
          stock: 1,
          inStock: true,
          brand: 'B'.repeat(201),
          updatedAt: serverTimestamp(),
        })
      );
    });

    it('rejects update with brand as a non-string value', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_ingredients', 'ing-brand-type'), {
          name: 'Rye',
          category: TEST_CATEGORY_ID,
          subcategory: 'bourbon',
          tags: [],
          unit: 'oz',
          type: 'consumable',
          inStock: false,
          quantity: 0,
          trackingType: 'volume',
          restockUnit: 'bottle',
          stock: 0,
          bottleSize: 750,
          bottleSizeUnit: 'ml',
          notes: '',
          shoppingListDefault: false,
          lowStockThreshold: 0,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      await assertFails(
        updateDoc(doc(authedDb, 'symposium_ingredients', 'ing-brand-type'), {
          stock: 1,
          inStock: true,
          brand: 42,
          updatedAt: serverTimestamp(),
        })
      );
    });
  });

  // ── 3. Intake update pattern ──────────────────────────────────────────────

  describe('intake update pattern', function () {
    it('allows partial update that increments stock, sets inStock and openBottleLevel', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_ingredients', 'ing-intake'), {
          name: 'Mezcal',
          category: TEST_CATEGORY_ID,
          subcategory: 'bourbon',
          tags: ['smoky'],
          unit: 'oz',
          type: 'consumable',
          inStock: false,
          quantity: 0,
          trackingType: 'volume',
          restockUnit: 'bottle',
          stock: 0,
          bottleSize: 750,
          bottleSizeUnit: 'ml',
          notes: '',
          shoppingListDefault: true,
          lowStockThreshold: 1,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      await assertSucceeds(
        updateDoc(doc(authedDb, 'symposium_ingredients', 'ing-intake'), {
          stock: 1,
          inStock: true,
          openBottleLevel: 'full',
          updatedAt: serverTimestamp(),
        })
      );
    });

    it('allows partial update that increments quantity for quantity-tracked ingredient', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_ingredients', 'ing-intake-qty'), {
          name: 'Maraschino Cherry',
          category: TEST_CATEGORY_ID,
          subcategory: 'bourbon',
          tags: [],
          unit: 'each',
          type: 'consumable',
          inStock: false,
          quantity: 0,
          trackingType: 'quantity',
          restockUnit: 'each',
          stock: 0,
          bottleSize: 0,
          bottleSizeUnit: 'ml',
          notes: '',
          shoppingListDefault: true,
          lowStockThreshold: 5,
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
        });
      });

      await assertSucceeds(
        updateDoc(doc(authedDb, 'symposium_ingredients', 'ing-intake-qty'), {
          quantity: 1,
          inStock: true,
          updatedAt: serverTimestamp(),
        })
      );
    });
  });

  // ── 4. Rejection cases ────────────────────────────────────────────────────

  describe('rejection cases', function () {
    it('rejects create with unknown extra field', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_ingredients', 'ing-extra-field'),
          makeIngredient({ unexpectedField: 'surprise' })
        )
      );
    });

    it('rejects create with invalid openBottleLevel', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_ingredients', 'ing-bad-level'),
          makeIngredient({ openBottleLevel: 'mostly-full' })
        )
      );
    });
  });
});

// ── symposium_categories — Firestore Security Rules ───────────────────────────

function makeCategory(overrides) {
  var base = {
    name: 'Craft Beer',
    type: 'ingredient',
    subcategories: ['lager', 'ale', 'stout'],
    sortOrder: 20,
  };
  return Object.assign({}, base, overrides || {});
}

describe('symposium_categories — Firestore Security Rules', function () {
  var testEnv;
  var authedDb;
  var unauthDb;
  var wrongDb;

  beforeAll(async function () {
    var firestoreConfig = {
      rules: readFileSync(RULES_PATH, 'utf8'),
    };

    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      var host = parts[0];
      var portString = parts[1];
      if (host) {
        firestoreConfig.host = host;
      }
      if (portString) {
        var parsedPort = parseInt(portString, 10);
        if (!isNaN(parsedPort)) {
          firestoreConfig.port = parsedPort;
        }
      }
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });

    authedDb = testEnv.authenticatedContext('user-001', SYMPOSIUM_TOKEN).firestore();
    unauthDb = testEnv.unauthenticatedContext().firestore();
    wrongDb = testEnv.authenticatedContext('user-002', { apps: ['other-app'] }).firestore();
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  afterEach(async function () {
    await testEnv.clearFirestore();
  });

  // ── Read access ──────────────────────────────────────────────────────────────

  describe('read access', function () {
    it('allows read for authenticated symposium user', async function () {
      await assertSucceeds(getDoc(doc(authedDb, 'symposium_categories', 'cat-test')));
    });

    it('denies read for unauthenticated user', async function () {
      await assertFails(getDoc(doc(unauthDb, 'symposium_categories', 'cat-test')));
    });

    it('denies read for user without symposium claim', async function () {
      await assertFails(getDoc(doc(wrongDb, 'symposium_categories', 'cat-test')));
    });
  });

  // ── Create ───────────────────────────────────────────────────────────────────

  describe('create', function () {
    it('allows create of a valid ingredient category', async function () {
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_categories', 'craft-beer'), makeCategory())
      );
    });

    it('allows create of a valid recipe category', async function () {
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_categories', 'tiki-2'), makeCategory({ type: 'recipe' }))
      );
    });

    it('allows create of a valid equipment category', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_categories', 'copper-tools'),
          makeCategory({ type: 'equipment' })
        )
      );
    });

    it('allows create of ingredient category with empty subcategories list', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_categories', 'empty-subs'),
          makeCategory({ type: 'ingredient', subcategories: [] })
        )
      );
    });

    it('allows create of equipment category with empty subcategories list', async function () {
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_categories', 'empty-subs-eq'),
          makeCategory({ type: 'equipment', subcategories: [] })
        )
      );
    });

    it('allows create with sortOrder of 0', async function () {
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_categories', 'zero-order'), makeCategory({ sortOrder: 0 }))
      );
    });

    it('rejects create with unknown extra field', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_categories', 'bad-cat'),
          makeCategory({ unexpectedField: 'oops' })
        )
      );
    });

    it('rejects create with missing required field (name)', async function () {
      var data = makeCategory();
      delete data.name;
      await assertFails(setDoc(doc(authedDb, 'symposium_categories', 'bad-cat'), data));
    });

    it('rejects create with empty name', async function () {
      await assertFails(
        setDoc(doc(authedDb, 'symposium_categories', 'bad-cat'), makeCategory({ name: '' }))
      );
    });

    it('rejects create with name exceeding 200 characters', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_categories', 'bad-cat'),
          makeCategory({ name: 'A'.repeat(201) })
        )
      );
    });

    it('rejects create with invalid type', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_categories', 'bad-type'),
          makeCategory({ type: 'cocktail' })
        )
      );
    });

    it('rejects create with sortOrder as string', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_categories', 'bad-order'),
          makeCategory({ sortOrder: '20' })
        )
      );
    });

    it('rejects create with negative sortOrder', async function () {
      await assertFails(
        setDoc(doc(authedDb, 'symposium_categories', 'bad-order'), makeCategory({ sortOrder: -1 }))
      );
    });

    it('rejects create with subcategories as string', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_categories', 'bad-subs'),
          makeCategory({ subcategories: 'bourbon' })
        )
      );
    });

    it('rejects create of recipe category with empty subcategories', async function () {
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_categories', 'recipe-no-subs'),
          makeCategory({ type: 'recipe', subcategories: [] })
        )
      );
    });

    it('denies create for unauthenticated user', async function () {
      await assertFails(
        setDoc(doc(unauthDb, 'symposium_categories', 'craft-beer'), makeCategory())
      );
    });

    it('denies create for user without symposium claim', async function () {
      await assertFails(setDoc(doc(wrongDb, 'symposium_categories', 'craft-beer'), makeCategory()));
    });
  });

  // ── Update ───────────────────────────────────────────────────────────────────

  describe('update', function () {
    it('allows update of name and subcategories', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_categories', 'cat-update'), makeCategory());
      });
      await assertSucceeds(
        setDoc(
          doc(authedDb, 'symposium_categories', 'cat-update'),
          makeCategory({ name: 'Updated Name', subcategories: ['lager'] })
        )
      );
    });

    it('allows update of sortOrder', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_categories', 'cat-reorder'), makeCategory());
      });
      await assertSucceeds(
        setDoc(doc(authedDb, 'symposium_categories', 'cat-reorder'), makeCategory({ sortOrder: 5 }))
      );
    });

    it('rejects update that changes type', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(
          doc(ctx.firestore(), 'symposium_categories', 'cat-type-change'),
          makeCategory({ type: 'ingredient' })
        );
      });
      await assertFails(
        setDoc(
          doc(authedDb, 'symposium_categories', 'cat-type-change'),
          makeCategory({ type: 'recipe' })
        )
      );
    });

    it('denies update for unauthenticated user', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(
          doc(ctx.firestore(), 'symposium_categories', 'cat-unauth-update'),
          makeCategory()
        );
      });
      await assertFails(
        setDoc(
          doc(unauthDb, 'symposium_categories', 'cat-unauth-update'),
          makeCategory({ name: 'Hacked' })
        )
      );
    });
  });

  // ── Delete ───────────────────────────────────────────────────────────────────

  describe('delete', function () {
    const { deleteDoc } = require('firebase/firestore');

    it('allows delete by authenticated symposium user', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_categories', 'cat-to-delete'), makeCategory());
      });
      await assertSucceeds(deleteDoc(doc(authedDb, 'symposium_categories', 'cat-to-delete')));
    });

    it('denies delete for unauthenticated user', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_categories', 'cat-unauth'), makeCategory());
      });
      await assertFails(deleteDoc(doc(unauthDb, 'symposium_categories', 'cat-unauth')));
    });

    it('denies delete for user without symposium claim', async function () {
      await testEnv.withSecurityRulesDisabled(async function (ctx) {
        await setDoc(doc(ctx.firestore(), 'symposium_categories', 'cat-wrong-app'), makeCategory());
      });
      await assertFails(deleteDoc(doc(wrongDb, 'symposium_categories', 'cat-wrong-app')));
    });
  });
});

// ── apps collection ───────────────────────────────────────────────────────────

describe('apps — Firestore Security Rules', function () {
  var testEnv;
  var adminDb;
  var appUserDb;
  var noClaimDb;
  var unauthDb;

  beforeAll(async function () {
    var firestoreConfig = {
      rules: readFileSync(RULES_PATH, 'utf8'),
    };

    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      var host = parts[0];
      var portString = parts[1];
      if (host) {
        firestoreConfig.host = host;
      }
      if (portString) {
        var parsedPort = parseInt(portString, 10);
        if (!isNaN(parsedPort)) {
          firestoreConfig.port = parsedPort;
        }
      }
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });
  });

  beforeEach(async function () {
    await testEnv.clearFirestore();

    // Seed an app document bypassing rules
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(doc(ctx.firestore(), 'apps', 'symposium'), {
        name: 'Symposium',
        description: 'The cocktail app',
      });
    });

    // User with admin: true custom claim
    adminDb = testEnv
      .authenticatedContext('admin-user', { admin: true, passkey: true })
      .firestore();

    // User with the apps: ['symposium'] claim but not admin
    appUserDb = testEnv.authenticatedContext('app-user', { apps: ['symposium'] }).firestore();

    // Authenticated user with no relevant claims
    noClaimDb = testEnv.authenticatedContext('no-claim-user', {}).firestore();

    // Unauthenticated
    unauthDb = testEnv.unauthenticatedContext().firestore();
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  describe('read access', function () {
    it('allows read for a user with the matching app claim', async function () {
      await assertSucceeds(getDoc(doc(appUserDb, 'apps', 'symposium')));
    });

    it('allows read for an admin user without the app claim', async function () {
      await assertSucceeds(getDoc(doc(adminDb, 'apps', 'symposium')));
    });

    it('denies read for an admin signed in with only a password (S-406)', async function () {
      var weak = testEnv.authenticatedContext('admin-user', { admin: true }).firestore();
      await assertFails(getDoc(doc(weak, 'apps', 'symposium')));
    });

    it('denies read for an authenticated user with no claims', async function () {
      await assertFails(getDoc(doc(noClaimDb, 'apps', 'symposium')));
    });

    it('denies read for an unauthenticated user', async function () {
      await assertFails(getDoc(doc(unauthDb, 'apps', 'symposium')));
    });
  });

  describe('write access', function () {
    it('denies write for an admin user', async function () {
      await assertFails(setDoc(doc(adminDb, 'apps', 'new-app'), { name: 'New App' }));
    });

    it('denies write for a user with app claim', async function () {
      await assertFails(setDoc(doc(appUserDb, 'apps', 'new-app'), { name: 'New App' }));
    });

    it('denies write for an unauthenticated user', async function () {
      await assertFails(setDoc(doc(unauthDb, 'apps', 'new-app'), { name: 'New App' }));
    });
  });
});

// ── loom_* collections ────────────────────────────────────────────────────────

describe('loom_* — Firestore Security Rules', function () {
  var testEnv;
  var loomDb;
  var wrongOwnerDb;
  var noClaimDb;
  var unauthDb;

  var OWNER_UID = 'owner-001';
  var SAVE_ID = 'save-001';

  beforeAll(async function () {
    var firestoreConfig = {
      rules: readFileSync(RULES_PATH, 'utf8'),
    };

    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      var host = parts[0];
      var portString = parts[1];
      if (host) {
        firestoreConfig.host = host;
      }
      if (portString) {
        var parsedPort = parseInt(portString, 10);
        if (!isNaN(parsedPort)) {
          firestoreConfig.port = parsedPort;
        }
      }
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });
  });

  beforeEach(async function () {
    await testEnv.clearFirestore();

    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      var db = ctx.firestore();
      await setDoc(doc(db, 'loom_worlds', 'world-001'), {
        name: 'Test World',
        status: 'published',
      });
      await setDoc(doc(db, 'loom_worlds', 'draft-001'), { name: 'Draft World', status: 'draft' });
      await setDoc(doc(db, 'loom_worlds', 'world-001', 'locations', 'loc_1'), { name: 'Town' });
      await setDoc(doc(db, 'loom_worlds', 'world-001', 'battleMaps', 'bm_cellar'), {
        name: 'The cellar',
        width: 6,
        height: 6,
        features: [{ id: 'casks', name: 'the casks', x: 1, y: 1 }],
      });
      await setDoc(doc(db, 'loom_worlds', 'world-001', 'statBlocks', 'gate-guard'), {
        id: 'gate-guard',
        name: 'Gate guard',
        statBlock: { attributes: { STR: 12 } },
      });
      // An item with something to read in it (L-771).
      await setDoc(doc(db, 'loom_worlds', 'world-001', 'items', 'letter'), {
        id: 'letter',
        name: 'A letter',
        text: 'Meet me at the mill.',
      });
      // Maps inside maps (L-901): a map and a place in the new shape.
      await setDoc(doc(db, 'loom_worlds', 'world-001', 'maps', 'map_top'), {
        kind: 'region',
        parent: null,
        name: 'Nisia',
        space: { width: 1000, height: 800 },
      });
      await setDoc(doc(db, 'loom_worlds', 'world-001', 'places', 'pl_port'), {
        mapId: 'map_top',
        name: 'The port',
        at: { x: 10, y: 20 },
      });
      await setDoc(doc(db, 'loom_world_state', 'world-001'), { worldClock: 0 });
      await setDoc(doc(db, 'loom_saves', SAVE_ID), {
        ownerUid: OWNER_UID,
        worldId: 'world-001',
      });
      await setDoc(doc(db, 'loom_saves', SAVE_ID, 'loom_turns', 'turn-001'), {
        index: 0,
        actionText: 'look around',
      });
      await setDoc(doc(db, 'loom_saves', SAVE_ID, 'seen', 'bm_tavern'), {
        mapId: 'bm_tavern',
        width: 3,
        height: 3,
        squares: 'AQA=',
      });
      await setDoc(doc(db, 'loom_softcanon', 'entity-001'), { name: 'Doral' });
    });

    loomDb = testEnv.authenticatedContext(OWNER_UID, { apps: ['loom'] }).firestore();
    wrongOwnerDb = testEnv.authenticatedContext('owner-002', { apps: ['loom'] }).firestore();
    noClaimDb = testEnv.authenticatedContext('no-claim-user', {}).firestore();
    unauthDb = testEnv.unauthenticatedContext().firestore();
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  describe('loom_worlds', function () {
    it('allows read for a user with the loom claim', async function () {
      await assertSucceeds(getDoc(doc(loomDb, 'loom_worlds', 'world-001')));
    });

    it('denies read for a user without the loom claim', async function () {
      await assertFails(getDoc(doc(noClaimDb, 'loom_worlds', 'world-001')));
    });

    it('denies read for an unauthenticated user', async function () {
      await assertFails(getDoc(doc(unauthDb, 'loom_worlds', 'world-001')));
    });

    it('denies client write even with the loom claim', async function () {
      await assertFails(setDoc(doc(loomDb, 'loom_worlds', 'world-002'), { name: 'Hack' }));
    });

    // Cartographer-loaded worlds (C-4): drafts belong to world builders.
    it('denies a loom player reading a draft world', async function () {
      await assertFails(getDoc(doc(loomDb, 'loom_worlds', 'draft-001')));
    });

    it('lets a loom player list published worlds only', async function () {
      await assertSucceeds(
        getDocs(query(collection(loomDb, 'loom_worlds'), where('status', '==', 'published')))
      );
      await assertFails(getDocs(collection(loomDb, 'loom_worlds')));
    });

    it('lets a cartographer user read drafts and entity subcollections', async function () {
      var builderDb = testEnv
        .authenticatedContext('builder-001', { apps: ['cartographer'] })
        .firestore();
      await assertSucceeds(getDoc(doc(builderDb, 'loom_worlds', 'draft-001')));
      await assertSucceeds(
        getDoc(doc(builderDb, 'loom_worlds', 'world-001', 'locations', 'loc_1'))
      );
      await assertFails(
        setDoc(doc(builderDb, 'loom_worlds', 'draft-001'), { status: 'published' })
      );
    });

    it('denies a loom player reading entity subcollections', async function () {
      await assertFails(getDoc(doc(loomDb, 'loom_worlds', 'world-001', 'locations', 'loc_1')));
    });

    // A player sees a battle map only through loomGetMap, which sends what
    // their character has seen of it (L-633): never the map document itself.
    it('denies a loom player reading or listing battle maps, even of a published world', async function () {
      await assertFails(getDoc(doc(loomDb, 'loom_worlds', 'world-001', 'battleMaps', 'bm_cellar')));
      await assertFails(getDocs(collection(loomDb, 'loom_worlds', 'world-001', 'battleMaps')));
      var builderDb = testEnv
        .authenticatedContext('builder-001', { apps: ['cartographer'] })
        .firestore();
      await assertSucceeds(
        getDoc(doc(builderDb, 'loom_worlds', 'world-001', 'battleMaps', 'bm_cellar'))
      );
    });
  });

  // Named stat blocks (L-393): builders read them; nobody writes them but
  // the server, and players never see them.
  describe('loom_worlds statBlocks', function () {
    it('lets a builder read them, a player not at all, and no client write them', async function () {
      var builderDb = testEnv
        .authenticatedContext('builder-001', { apps: ['cartographer'] })
        .firestore();
      var ref = (d) => doc(d, 'loom_worlds', 'world-001', 'statBlocks', 'gate-guard');
      await assertSucceeds(getDoc(ref(builderDb)));
      await assertFails(getDoc(ref(loomDb)));
      await assertFails(setDoc(ref(builderDb), { id: 'gate-guard', name: 'Changed' }));
      await assertFails(
        setDoc(doc(builderDb, 'loom_worlds', 'world-001', 'statBlocks', 'new-one'), { name: 'x' })
      );
      await assertFails(setDoc(ref(loomDb), { name: 'x' }));
    });
  });

  // The catalog of items (L-771): builders read it; nobody writes it but the
  // server, and players never see it, so an unread letter stays unread.
  describe('loom_worlds items', function () {
    it('lets a builder read them, a player not at all, and no client write them', async function () {
      var builderDb = testEnv
        .authenticatedContext('builder-001', { apps: ['cartographer'] })
        .firestore();
      var ref = (d) => doc(d, 'loom_worlds', 'world-001', 'items', 'letter');
      await assertSucceeds(getDoc(ref(builderDb)));
      await assertFails(getDoc(ref(loomDb)));
      await assertFails(setDoc(ref(builderDb), { id: 'letter', name: 'Changed' }));
      await assertFails(setDoc(ref(loomDb), { name: 'x' }));
    });
  });

  // Maps and places in the levels model (L-901): builders read them; nobody
  // writes them but the server, and players never see them.
  describe('loom_worlds maps and places', function () {
    it('lets a builder read them, a player not at all, and no client write them', async function () {
      var builderDb = testEnv
        .authenticatedContext('builder-001', { apps: ['cartographer'] })
        .firestore();
      for (const [name, id] of [
        ['maps', 'map_top'],
        ['places', 'pl_port'],
      ]) {
        var ref = (d) => doc(d, 'loom_worlds', 'world-001', name, id);
        await assertSucceeds(getDoc(ref(builderDb)));
        await assertSucceeds(getDocs(collection(builderDb, 'loom_worlds', 'world-001', name)));
        await assertFails(getDoc(ref(loomDb)));
        await assertFails(getDocs(collection(loomDb, 'loom_worlds', 'world-001', name)));
        await assertFails(getDoc(ref(noClaimDb)));
        await assertFails(setDoc(ref(builderDb), { name: 'Changed' }));
        await assertFails(
          setDoc(doc(builderDb, 'loom_worlds', 'world-001', name, 'new'), { name: 'x' })
        );
        await assertFails(setDoc(ref(loomDb), { name: 'x' }));
      }
    });
  });

  describe('loom_world_state', function () {
    it('allows read for a user with the loom claim', async function () {
      await assertSucceeds(getDoc(doc(loomDb, 'loom_world_state', 'world-001')));
    });

    it('denies read for a user without the loom claim', async function () {
      await assertFails(getDoc(doc(noClaimDb, 'loom_world_state', 'world-001')));
    });

    it('denies client write even with the loom claim', async function () {
      await assertFails(setDoc(doc(loomDb, 'loom_world_state', 'world-001'), { worldClock: 999 }));
    });
  });

  describe('loom_saves', function () {
    it('allows the owner to read their own save', async function () {
      await assertSucceeds(getDoc(doc(loomDb, 'loom_saves', SAVE_ID)));
    });

    it('denies read for a different loom-claimed user', async function () {
      await assertFails(getDoc(doc(wrongOwnerDb, 'loom_saves', SAVE_ID)));
    });

    it('denies read for a user without the loom claim', async function () {
      await assertFails(getDoc(doc(noClaimDb, 'loom_saves', SAVE_ID)));
    });

    it('denies client write even by the owner', async function () {
      await assertFails(
        setDoc(doc(loomDb, 'loom_saves', SAVE_ID), { ownerUid: OWNER_UID, worldId: 'world-001' })
      );
    });

    it('denies client create of a new save by the owner', async function () {
      await assertFails(
        setDoc(doc(loomDb, 'loom_saves', 'save-new'), {
          ownerUid: OWNER_UID,
          worldId: 'world-001',
        })
      );
    });

    describe('loom_turns subcollection', function () {
      it('allows the owner to read their own turn log', async function () {
        await assertSucceeds(getDoc(doc(loomDb, 'loom_saves', SAVE_ID, 'loom_turns', 'turn-001')));
      });

      it('denies read for a different loom-claimed user', async function () {
        await assertFails(
          getDoc(doc(wrongOwnerDb, 'loom_saves', SAVE_ID, 'loom_turns', 'turn-001'))
        );
      });

      it('denies client write even by the owner', async function () {
        await assertFails(
          setDoc(doc(loomDb, 'loom_saves', SAVE_ID, 'loom_turns', 'turn-002'), {
            index: 1,
            actionText: 'hack',
          })
        );
      });
    });

    // What a save has seen on each map (L-632) is the server's alone: the
    // browser is sent only what has been seen (L-633).
    describe('seen subcollection', function () {
      it('denies read even by the owner', async function () {
        await assertFails(getDoc(doc(loomDb, 'loom_saves', SAVE_ID, 'seen', 'bm_tavern')));
      });

      it('denies client write even by the owner', async function () {
        await assertFails(
          setDoc(doc(loomDb, 'loom_saves', SAVE_ID, 'seen', 'bm_tavern'), {
            mapId: 'bm_tavern',
            width: 3,
            height: 3,
            squares: '//8=',
          })
        );
      });
    });
  });

  describe('loom_softcanon', function () {
    it('allows read for a user with the loom claim', async function () {
      await assertSucceeds(getDoc(doc(loomDb, 'loom_softcanon', 'entity-001')));
    });

    it('denies read for a user without the loom claim', async function () {
      await assertFails(getDoc(doc(noClaimDb, 'loom_softcanon', 'entity-001')));
    });

    it('denies client write even with the loom claim', async function () {
      await assertFails(
        setDoc(doc(loomDb, 'loom_softcanon', 'entity-002'), { name: 'Hacked NPC' })
      );
    });
  });
});

describe('scriptorium_notes — Firestore Security Rules', function () {
  var testEnv;
  var ownerDb;
  var adminDb;
  var unauthDb;

  var OWNER_UID = 'scribe-001';
  var NOTE_ID = 'note-001';

  beforeAll(async function () {
    var firestoreConfig = { rules: readFileSync(RULES_PATH, 'utf8') };
    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      if (parts[0]) firestoreConfig.host = parts[0];
      var parsedPort = parseInt(parts[1], 10);
      if (!isNaN(parsedPort)) firestoreConfig.port = parsedPort;
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });
  });

  beforeEach(async function () {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(doc(ctx.firestore(), 'scriptorium_notes', NOTE_ID), {
        ownerUid: OWNER_UID,
        title: 'A note',
        body: '',
      });
    });
    // Notes are reached only through the MCP connector (Admin SDK), so even
    // the owner holding the scriptorium claim — or an admin — has no client access.
    ownerDb = testEnv.authenticatedContext(OWNER_UID, { apps: ['scriptorium'] }).firestore();
    adminDb = testEnv
      .authenticatedContext('admin-001', { admin: true, apps: ['scriptorium'] })
      .firestore();
    unauthDb = testEnv.unauthenticatedContext().firestore();
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  it('denies the owner reading their note directly', async function () {
    await assertFails(getDoc(doc(ownerDb, 'scriptorium_notes', NOTE_ID)));
  });

  it('denies the owner creating a note directly', async function () {
    await assertFails(
      setDoc(doc(ownerDb, 'scriptorium_notes', 'note-002'), { ownerUid: OWNER_UID, title: 'x' })
    );
  });

  it('denies the owner updating a note directly', async function () {
    await assertFails(updateDoc(doc(ownerDb, 'scriptorium_notes', NOTE_ID), { title: 'changed' }));
  });

  it('denies an admin reading notes directly', async function () {
    await assertFails(getDoc(doc(adminDb, 'scriptorium_notes', NOTE_ID)));
  });

  it('denies unauthenticated reads', async function () {
    await assertFails(getDoc(doc(unauthDb, 'scriptorium_notes', NOTE_ID)));
  });
});

describe('auth_passkeys and auth_challenges — Firestore Security Rules', function () {
  const { deleteDoc } = require('firebase/firestore');
  var testEnv;
  var clients;

  var OWNER_UID = 'keyholder-001';

  beforeAll(async function () {
    var hostAndPort = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(RULES_PATH, 'utf8'),
        host: hostAndPort[0],
        port: parseInt(hostAndPort[1], 10),
      },
    });
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      var db = ctx.firestore();
      for (var name of ['auth_passkeys', 'auth_challenges']) {
        await setDoc(doc(db, name, 'one'), { uid: OWNER_UID });
      }
    });
    // Only the passkey functions (Admin SDK) use them: not the owner, nor an admin.
    clients = {
      owner: testEnv.authenticatedContext(OWNER_UID, { passkey: true }).firestore(),
      admin: testEnv.authenticatedContext('admin-001', { admin: true }).firestore(),
      nobody: testEnv.unauthenticatedContext().firestore(),
    };
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  for (const name of ['auth_passkeys', 'auth_challenges']) {
    for (const who of ['owner', 'admin', 'nobody']) {
      it('denies ' + who + ' reading and writing ' + name, async function () {
        var db = clients[who];
        await assertFails(getDoc(doc(db, name, 'one')));
        await assertFails(setDoc(doc(db, name, 'two'), { uid: OWNER_UID }));
        await assertFails(updateDoc(doc(db, name, 'one'), { uid: 'someone-else' }));
        await assertFails(deleteDoc(doc(db, name, 'one')));
      });
    }
  }
});

describe('admin_audit — Firestore Security Rules', function () {
  const { deleteDoc, collection, getDocs } = require('firebase/firestore');
  var testEnv;
  var clients;

  beforeAll(async function () {
    var hostAndPort = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(RULES_PATH, 'utf8'),
        host: hostAndPort[0],
        port: parseInt(hostAndPort[1], 10),
      },
    });
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(doc(ctx.firestore(), 'admin_audit', 'one'), {
        action: 'access.set',
        target: { uid: 'user-001' },
      });
    });
    clients = {
      admin: testEnv
        .authenticatedContext('admin-001', { admin: true, passkey: true })
        .firestore(),
      // The same admin, with a code from an authenticator app as a second step.
      adminByCode: testEnv
        .authenticatedContext('admin-001', {
          admin: true,
          firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
        })
        .firestore(),
      // With only a password.
      weakAdmin: testEnv
        .authenticatedContext('admin-001', {
          admin: true,
          passkey: false,
          firebase: { sign_in_provider: 'password' },
        })
        .firestore(),
      strongUser: testEnv.authenticatedContext('user-002', { passkey: true }).firestore(),
      // The one an entry is about, and an app's admin, are not Olympus admins.
      target: testEnv.authenticatedContext('user-001', { apps: ['admin'] }).firestore(),
      appAdmin: testEnv
        .authenticatedContext('chief-001', {
          apps: ['palaestra'],
          roles: { palaestra: 'admin' },
          passkey: true,
        })
        .firestore(),
      nobody: testEnv.unauthenticatedContext().firestore(),
    };
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  for (const who of ['admin', 'adminByCode']) {
    it('lets an ' + who + ' read and list it', async function () {
      await assertSucceeds(getDoc(doc(clients[who], 'admin_audit', 'one')));
      await assertSucceeds(getDocs(collection(clients[who], 'admin_audit')));
    });
  }

  for (const who of ['weakAdmin', 'strongUser', 'target', 'appAdmin', 'nobody']) {
    it('denies ' + who + ' reading it', async function () {
      await assertFails(getDoc(doc(clients[who], 'admin_audit', 'one')));
      await assertFails(getDocs(collection(clients[who], 'admin_audit')));
    });
  }

  for (const who of ['admin', 'target', 'nobody']) {
    it('denies ' + who + ' writing it', async function () {
      await assertFails(setDoc(doc(clients[who], 'admin_audit', 'two'), { action: 'made-up' }));
      await assertFails(updateDoc(doc(clients[who], 'admin_audit', 'one'), { action: 'other' }));
      await assertFails(deleteDoc(doc(clients[who], 'admin_audit', 'one')));
    });
  }
});

describe('mcp_* — Firestore Security Rules', function () {
  var testEnv;

  beforeAll(async function () {
    var firestoreConfig = { rules: readFileSync(RULES_PATH, 'utf8') };
    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      if (parts[0]) firestoreConfig.host = parts[0];
      var parsedPort = parseInt(parts[1], 10);
      if (!isNaN(parsedPort)) firestoreConfig.port = parsedPort;
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  // The OAuth server, audit log, and rate limiter are written only by the
  // mcpServer function via the Admin SDK; no client — not even an admin — may
  // read or write them (default deny, no match blocks).
  var COLLECTIONS = [
    'mcp_oauth_clients',
    'mcp_oauth_codes',
    'mcp_oauth_tokens',
    'mcp_oauth_grants',
    'mcp_audit',
    'mcp_rate_limits',
  ];

  COLLECTIONS.forEach(function (collection) {
    it('denies admin reads and writes on ' + collection, async function () {
      var adminDb = testEnv
        .authenticatedContext('admin-001', { admin: true, apps: ['scriptorium'] })
        .firestore();
      await assertFails(getDoc(doc(adminDb, collection, 'any')));
      await assertFails(setDoc(doc(adminDb, collection, 'any'), { x: 1 }));
    });
  });
});

describe('studio_images — Firestore Security Rules (L-701)', function () {
  var testEnv;
  var deleteDoc = require('firebase/firestore').deleteDoc;

  beforeAll(async function () {
    var firestoreConfig = { rules: readFileSync(RULES_PATH, 'utf8') };
    var emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    if (emulatorHost) {
      var parts = emulatorHost.split(':');
      if (parts[0]) firestoreConfig.host = parts[0];
      var parsedPort = parseInt(parts[1], 10);
      if (!isNaN(parsedPort)) firestoreConfig.port = parsedPort;
    } else {
      firestoreConfig.host = '127.0.0.1';
      firestoreConfig.port = 8080;
    }
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: firestoreConfig,
    });
  });

  beforeEach(async function () {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(doc(ctx.firestore(), 'studio_images', 'img_0001'), {
        title: 'Harbour',
        kind: 'town',
      });
    });
  });

  afterAll(async function () {
    await testEnv.cleanup();
  });

  var dbAs = function (apps) {
    return testEnv.authenticatedContext('user-001', { apps: apps }).firestore();
  };

  it('lets an editor (the cartographer claim) read the library', async function () {
    await assertSucceeds(getDoc(doc(dbAs(['cartographer']), 'studio_images', 'img_0001')));
  });

  it('lets a Muse writer (the muse claim alone) read the library, its jobs and its styles (M-104)', async function () {
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      var admin = ctx.firestore();
      await setDoc(doc(admin, 'studio_jobs', 'job_0001'), { state: 'queued' });
      await setDoc(doc(admin, 'studio_styles', 'sty_0001'), { name: 'Ink' });
    });
    var writer = dbAs(['muse']);
    await assertSucceeds(getDoc(doc(writer, 'studio_images', 'img_0001')));
    await assertSucceeds(getDoc(doc(writer, 'studio_jobs', 'job_0001')));
    await assertSucceeds(getDoc(doc(writer, 'studio_styles', 'sty_0001')));
    // Reading only: the server writes.
    await assertFails(setDoc(doc(writer, 'studio_images', 'img_0002'), { title: 'New' }));
    await assertFails(deleteDoc(doc(writer, 'studio_images', 'img_0001')));
    // The costs stay the server's.
    await assertFails(getDoc(doc(writer, 'studio_costs_month', '2026-10')));
  });

  it('keeps it from players, anyone else, and the signed-out', async function () {
    await assertFails(getDoc(doc(dbAs(['loom']), 'studio_images', 'img_0001')));
    await assertFails(getDoc(doc(dbAs([]), 'studio_images', 'img_0001')));
    await assertFails(
      getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'studio_images', 'img_0001'))
    );
  });

  it('lets nobody write it directly, editors included', async function () {
    var editor = dbAs(['cartographer']);
    await assertFails(setDoc(doc(editor, 'studio_images', 'img_0002'), { title: 'New' }));
    await assertFails(setDoc(doc(editor, 'studio_images', 'img_0001'), { title: 'Changed' }));
    await assertFails(deleteDoc(doc(editor, 'studio_images', 'img_0001')));
  });

  it('lets editors read generation jobs, and nobody write them (L-707)', async function () {
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(doc(ctx.firestore(), 'studio_jobs', 'job_0001'), { state: 'queued' });
    });
    await assertSucceeds(getDoc(doc(dbAs(['cartographer']), 'studio_jobs', 'job_0001')));
    await assertFails(getDoc(doc(dbAs(['loom']), 'studio_jobs', 'job_0001')));
    await assertFails(
      setDoc(doc(dbAs(['cartographer']), 'studio_jobs', 'job_0001'), { state: 'done' })
    );
  });

  it('lets editors read styles, and nobody write them (L-709)', async function () {
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(doc(ctx.firestore(), 'studio_styles', 'sty_0001'), { name: 'Ink' });
    });
    await assertSucceeds(getDoc(doc(dbAs(['cartographer']), 'studio_styles', 'sty_0001')));
    await assertFails(getDoc(doc(dbAs(['loom']), 'studio_styles', 'sty_0001')));
    await assertFails(
      setDoc(doc(dbAs(['cartographer']), 'studio_styles', 'sty_0001'), { name: 'Oil' })
    );
  });

  it('keeps the costs server-only, editors included (L-706)', async function () {
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      var admin = ctx.firestore();
      await setDoc(doc(admin, 'studio_costs_month', '2026-10'), { micros: 1 });
      await setDoc(doc(admin, 'studio_costs', 'cost_1'), { micros: 1 });
    });
    var editor = dbAs(['cartographer']);
    await assertFails(getDoc(doc(editor, 'studio_costs_month', '2026-10')));
    await assertFails(getDoc(doc(editor, 'studio_costs', 'cost_1')));
    await assertFails(setDoc(doc(editor, 'studio_costs', 'cost_2'), { micros: 0 }));
  });

  it('keeps game systems server-only, editors and players included (L-801)', async function () {
    await testEnv.withSecurityRulesDisabled(async function (ctx) {
      await setDoc(doc(ctx.firestore(), 'loom_systems', 'pirate-d20'), { name: 'Pirates' });
    });
    for (var apps of [['cartographer'], ['loom'], ['cartographer', 'loom']]) {
      var db = dbAs(apps);
      await assertFails(getDoc(doc(db, 'loom_systems', 'pirate-d20')));
      await assertFails(setDoc(doc(db, 'loom_systems', 'pirate-d20'), { name: 'Mine' }));
      await assertFails(setDoc(doc(db, 'loom_systems', 'new-one'), { name: 'New' }));
    }
    var admin = testEnv.authenticatedContext('admin-001', { admin: true }).firestore();
    await assertFails(getDoc(doc(admin, 'loom_systems', 'pirate-d20')));
    await assertFails(
      getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'loom_systems', 'pirate-d20'))
    );
  });
});
