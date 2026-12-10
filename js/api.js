// Data sources: Open Food Facts for packaged products, TheMealDB for recipes.
// Both are public, keyless APIs. Nothing here invents a value: a missing field stays null.

const OFF_BASE = 'https://world.openfoodfacts.org/api/v2/product/';
const OFF_FIELDS = [
  'code', 'product_name', 'product_name_ar', 'product_name_en', 'generic_name',
  'brands', 'quantity', 'nutriscore_grade', 'nutriments',
  'image_front_url', 'image_front_small_url', 'image_url',
  'ingredients_text', 'ingredients_text_ar', 'ingredients_text_en', 'countries_tags',
].join(',');

const MEAL_BASE = 'https://www.themealdb.com/api/json/v1/1/';

async function getJSON(url, tries = 2) {
  let lastError;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      lastError = err;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 700));
    }
  }
  throw lastError || new Error('network');
}

function firstNumber(nutriments, keys) {
  for (const key of keys) {
    const raw = nutriments ? nutriments[key] : undefined;
    if (raw === undefined || raw === null || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function normalizeBarcode(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12) return '0' + digits; // UPC-A as EAN-13
  return digits;
}

export async function fetchProduct(barcode) {
  const code = normalizeBarcode(barcode);
  const data = await getJSON(OFF_BASE + encodeURIComponent(code) + '.json?fields=' + OFF_FIELDS, 2);
  if (!data || data.status === 0 || !data.product) return { found: false, code };

  const p = data.product;
  const nutriments = p.nutriments || {};

  const sugars = firstNumber(nutriments, ['sugars_100g', 'sugars_value']);
  const fats = firstNumber(nutriments, ['fat_100g', 'fat_value']);
  const saturated = firstNumber(nutriments, ['saturated-fat_100g', 'saturated-fat_value']);
  let salt = firstNumber(nutriments, ['salt_100g', 'salt_value']);
  let saltFromSodium = false;
  if (salt === null) {
    const sodium = firstNumber(nutriments, ['sodium_100g', 'sodium_value']);
    if (sodium !== null) {
      salt = sodium * 2.5; // salt (g) = sodium (g) x 2.5
      saltFromSodium = true;
    }
  }

  const grade = String(p.nutriscore_grade || '').toLowerCase();
  const nutriScore = ['a', 'b', 'c', 'd', 'e'].includes(grade) ? grade : null;

  const nameAr = (p.product_name_ar || '').trim();
  const nameRaw = (p.product_name || '').trim();
  const nameEn = (p.product_name_en || '').trim();

  let name = nameAr || nameRaw || nameEn;
  let nameLanguage = nameAr ? 'ar' : nameRaw ? 'raw' : nameEn ? 'en' : null;
  if (!name) { name = p.generic_name || ''; nameLanguage = name ? 'raw' : null; }

  const brand = String(p.brands || '').split(',')[0].trim();

  const ingredientsAr = (p.ingredients_text_ar || '').trim();
  const ingredientsRaw = (p.ingredients_text || '').trim();
  const ingredientsEn = (p.ingredients_text_en || '').trim();
  const ingredients = ingredientsAr || ingredientsRaw || ingredientsEn;
  const ingredientsLanguage = ingredientsAr ? 'ar' : ingredientsRaw || ingredientsEn ? 'en' : null;

  return {
    found: true,
    code: p.code || code,
    name,
    nameLanguage,
    brand,
    quantity: (p.quantity || '').trim(),
    image: p.image_front_url || p.image_front_small_url || p.image_url || '',
    nutriScore,
    nutrition: { sugars, salt, saturated, fats, saltFromSodium },
    ingredients,
    ingredientsLanguage,
  };
}

export const CATEGORIES = [
  'Beef', 'Chicken', 'Dessert', 'Lamb', 'Miscellaneous', 'Pasta',
  'Seafood', 'Side', 'Starter', 'Vegan', 'Vegetarian', 'Breakfast',
];

function mealThumb(url) {
  return url ? url + '/medium' : '';
}

export async function listByCategory(category) {
  const data = await getJSON(MEAL_BASE + 'filter.php?c=' + encodeURIComponent(category), 2);
  const meals = (data && data.meals) || [];
  return meals.map((m) => ({
    id: m.idMeal,
    title: m.strMeal,
    thumb: mealThumb(m.strMealThumb),
    category,
    area: '',
  }));
}

export async function searchMeals(term) {
  const data = await getJSON(MEAL_BASE + 'search.php?s=' + encodeURIComponent(term), 2);
  const meals = (data && data.meals) || [];
  return meals.map((m) => ({
    id: m.idMeal,
    title: m.strMeal,
    thumb: mealThumb(m.strMealThumb),
    category: m.strCategory || '',
    area: m.strArea || '',
  }));
}

function splitSteps(instructions) {
  const raw = String(instructions || '').replace(/\r/g, '');
  let parts = raw.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 1) {
    const sentences = raw.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).filter(Boolean);
    parts = [];
    for (let i = 0; i < sentences.length; i += 2) {
      parts.push(sentences.slice(i, i + 2).join(' '));
    }
  }
  return parts.filter((p) => p.length > 1);
}

export async function fetchMeal(id) {
  const data = await getJSON(MEAL_BASE + 'lookup.php?i=' + encodeURIComponent(id), 2);
  const meal = data && data.meals && data.meals[0];
  if (!meal) return null;

  const ingredients = [];
  for (let i = 1; i <= 20; i++) {
    const name = (meal['strIngredient' + i] || '').trim();
    const measure = (meal['strMeasure' + i] || '').trim();
    if (name) ingredients.push({ name, measure });
  }

  return {
    id: meal.idMeal,
    title: meal.strMeal,
    thumb: meal.strMealThumb || '',
    category: meal.strCategory || '',
    area: meal.strArea || '',
    tags: String(meal.strTags || '').split(',').map((s) => s.trim()).filter(Boolean),
    instructions: meal.strInstructions || '',
    steps: splitSteps(meal.strInstructions),
    youtube: meal.strYoutube || '',
    source: meal.strSource || '',
    ingredients,
  };
}

const CACHE_KEY = 'malsaq.allmeals.v1';
const CACHE_TTL = 12 * 60 * 60 * 1000;

function readCache(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.at || Date.now() - parsed.at > CACHE_TTL) return null;
    return parsed.items;
  } catch (err) { return null; }
}

function writeCache(key, items) {
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), items })); } catch (err) { /* ignore */ }
}

// The browse-everything list: the free API has no single "all meals" call, so the
// categories are merged once and kept for half a day.
export async function listAllMeals() {
  const cached = readCache(CACHE_KEY);
  if (cached && cached.length) return cached;
  const results = await Promise.allSettled(CATEGORIES.map((c) => listByCategory(c)));
  const seen = new Set();
  const items = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const m of r.value) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      items.push(m);
    }
  }
  if (!items.length) throw new Error('all categories failed');
  writeCache(CACHE_KEY, items);
  return items;
}
