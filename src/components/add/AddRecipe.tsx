/**
 * In-browser recipe authoring wizard (a client-only React island).
 *
 * Flow: import a URL (via the CORS-proxy Worker) or write by hand → review each
 * ingredient's USDA match and metric weight → see live per-serving macros and
 * scores → publish, which commits the markdown to the repo and auto-redeploys.
 * Sign-in (in the header, or inline at publish time) gates only the commit. The
 * compute logic lives in ./addLib + src/core; this file is the UI and orchestration.
 */
import { useMemo, useState, useEffect } from 'react';
import { extractRecipe } from '../../core/extract';
import { toRecipeMarkdown, recipeFilename, type RecipeDraft } from '../../core/markdown';
import { commitTextFile, GitHubError, RECIPE_REPO } from '../../core/github';
import { fetchAndCommitHeroImage } from '../../core/hero-image';
import { recordPending, prunePending, isBuildFresh } from '../../core/pending';
import type { NutriCategory } from '../../core/nutriscore';
import { COOKING_METHODS, type CookingMethod } from '../../core/cooking';
import type { ValidationResult } from '../../core/validate';
import allowlistData from '../../data/validation-allowlist.json';
import {
  EMPTY_FORM,
  loadFoods,
  linesToRows,
  reparseRows,
  buildDraft,
  computeNutrition,
  rowsToResolved,
  withInferredPrep,
  validateRows,
  validateMethod,
  normalizeRows,
  formFromExtract,
  formFromRecipe,
  rowsFromIngredients,
  splitMethodBody,
  selectedConfidence,
  selectMatch,
  starchFormsFor,
  type FormState,
  type IngredientRow,
  type StoredRecipe,
  type StoredIngredient,
} from './addLib';
import {
  type AuthSession,
  signIn,
  refreshSession,
  freshSession,
  loadSession,
  saveSession,
  notifyAuthChange,
  onAuthChange,
} from './auth';
import { GITHUB_MARK_PATH } from '../../lib/icons';
import { withBase } from '../../lib/url';
import { buildScoreDials, hasAnyScore } from '../../lib/recipe';
import ScoreDial from './ScoreDial';

/** (recipe slug, issue code) pairs whose gate errors are allowed (src/data/validation-allowlist.json). */
/** Review-row wording of each starch form. */
const STARCH_FORM_LABEL: Record<NonNullable<IngredientRow['starchForm']>, string> = {
  dough: 'boiled pasta dough',
  biscuit: 'baked biscuit',
  mashed: 'mashed',
};

const ALLOWED = new Set((allowlistData as { slug: string; code: string }[]).map((a) => `${a.slug}|${a.code}`));

const PROXY = (import.meta.env.PUBLIC_IMPORT_PROXY as string | undefined)?.trim();

export default function AddRecipe() {
  // The GitHub session (tokens) lives in sessionStorage via auth.ts.
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authState, setAuthState] = useState<'idle' | 'checking' | 'error'>('idle');
  const [authMsg, setAuthMsg] = useState('');

  // Restore a sign-in from this tab's sessionStorage on mount.
  useEffect(() => {
    const restored = loadSession();
    if (restored) setSession(restored);
  }, []);

  // Reflect a sign-in/out done from the header widget (same tab).
  useEffect(() => {
    return onAuthChange(() => {
      const s = loadSession();
      setSession(s);
      if (!s) {
        setAuthState('idle');
        setAuthMsg('');
      }
    });
  }, []);

  // The food database (~several MB) is fetched lazily, not bundled. The form is
  // usable immediately; ingredient matching/parsing waits until it's ready.
  const [foodsLoaded, setFoodsLoaded] = useState(false);
  const [foodsError, setFoodsError] = useState(false);
  const fetchFoods = () => {
    setFoodsError(false);
    loadFoods()
      .then(() => setFoodsLoaded(true))
      .catch(() => setFoodsError(true));
  };
  useEffect(fetchFoods, []);

  // Recipe content.
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [ingredientsText, setIngredientsText] = useState('');
  const [rows, setRows] = useState<IngredientRow[]>([]);
  // What the house rules auto-fixed on the last import / parse (houseRules.ts normalizeRecipe).
  const [autoFixes, setAutoFixes] = useState<string[]>([]);

  // Edit mode: ?edit=<slug> loads an existing recipe to overwrite in place.
  const [editSlug, setEditSlug] = useState<string | null>(null);
  const [editPath, setEditPath] = useState<string | null>(null);
  const [editCreatedAt, setEditCreatedAt] = useState<string | null>(null);
  // Frontmatter fields the form doesn't manage + body content around the
  // numbered method — carried through an edit so a save never strips them.
  const [editPreserved, setEditPreserved] = useState<Partial<RecipeDraft>>({});
  const [editBodyBefore, setEditBodyBefore] = useState('');
  const [editBodyAfter, setEditBodyAfter] = useState('');
  // The imageUrl as loaded, so an edit re-fetches the hero only when the user
  // actually changes the URL (not on every save of an imported recipe).
  const [editImageUrl, setEditImageUrl] = useState('');
  const [editError, setEditError] = useState('');

  // Seed the form + ingredient rows + preserved fields from a stored draft (a
  // just-published recipe whose rebuild hasn't landed, held in localStorage).
  // RecipeDraft is a structural superset of StoredRecipe, so it feeds
  // formFromRecipe / rowsFromIngredients directly (no field list to keep in sync).
  function seedFromDraft(slug: string, d: RecipeDraft, path?: string) {
    setForm(formFromRecipe(d, d.instructions));
    setIngredientsText(d.ingredients.map((i) => i.raw).join('\n'));
    setRows(rowsFromIngredients(d.ingredients));
    setEditCreatedAt(d.createdAt ?? null);
    setEditPath(path ?? `src/content/recipes/${slug}.md`);
    setEditImageUrl(d.imageUrl ?? '');
    setEditPreserved({
      difficulty: d.difficulty,
      image: d.image,
      imageAlt: d.imageAlt,
      author: d.author,
      yield: d.yield,
      slug: d.slug,
    });
    setEditBodyBefore(d.bodyBefore ?? '');
    setEditBodyAfter(d.bodyAfter ?? '');
  }

  // Load the recipe to edit. Prefer a pending local copy only while its rebuild
  // hasn't landed (so a just-created/edited recipe is editable immediately);
  // once the build is fresh, the static /recipe-data projection is authoritative.
  useEffect(() => {
    if (!foodsLoaded) return; // seeding builds ingredient rows, which need the food DB
    const slug = new URLSearchParams(window.location.search).get('edit');
    if (!slug) return;
    setEditSlug(slug);

    const buildTime =
      Number(document.querySelector<HTMLMetaElement>('meta[name="x-build-time"]')?.content) || 0;
    const pending = prunePending(Date.now()).find(
      (m) => m.slug === slug && (m.kind === 'create' || m.kind === 'edit') && m.recipe,
    );
    if (pending?.recipe && !isBuildFresh(pending, buildTime)) {
      seedFromDraft(slug, pending.recipe, pending.path);
      return;
    }

    let ignore = false;
    (async () => {
      try {
        const res = await fetch(withBase(`/recipe-data/${encodeURIComponent(slug)}.json`));
        if (!res.ok) throw new Error(`Couldn’t load “${slug}” to edit (${res.status}).`);
        const data = (await res.json()) as {
          path: string;
          createdAt: string | null;
          body: string;
          preserved: Partial<RecipeDraft>;
          recipe: StoredRecipe & { ingredients?: StoredIngredient[] };
        };
        if (ignore) return;
        const ings = data.recipe.ingredients ?? [];
        const { steps, before, after } = splitMethodBody(data.body ?? '');
        setForm(formFromRecipe(data.recipe, steps));
        setIngredientsText(ings.map((i) => i.raw).join('\n'));
        setRows(rowsFromIngredients(ings));
        setEditCreatedAt(data.createdAt);
        setEditPath(data.path);
        setEditImageUrl(data.recipe.imageUrl ?? '');
        setEditPreserved(data.preserved ?? {});
        setEditBodyBefore(before);
        setEditBodyAfter(after);
      } catch (err) {
        if (!ignore) setEditError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      ignore = true;
    };
  }, [foodsLoaded]);

  // Import + publish status.
  const [importUrl, setImportUrl] = useState('');
  const [importState, setImportState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [importMsg, setImportMsg] = useState('');
  const [publishState, setPublishState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [publishMsg, setPublishMsg] = useState('');

  // On a successful publish, let the confirmation land, then navigate away. An
  // edit returns to its own recipe page (where the full preview shows the change);
  // a brand-new recipe has no page yet, so go to the index (its card is injected).
  useEffect(() => {
    if (publishState !== 'done') return;
    const target = editSlug ? withBase(`/recipes/${editSlug}`) : withBase('/');
    const t = setTimeout(() => window.location.assign(target), 2200);
    return () => clearTimeout(t);
  }, [publishState, editSlug]);

  // Juiced produce counts its juice share in the macros too (core/juice.ts), so the macros read
  // the prep the draft will store.
  const prepped = useMemo(() => withInferredPrep(rows, form.course, form.instructions), [rows, form.course, form.instructions]);
  const resolved = useMemo(() => rowsToResolved(prepped), [prepped]);
  const macro = useMemo(() => computeNutrition(prepped, form.servings, resolved), [prepped, form.servings, resolved]);
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const draft = useMemo(() => buildDraft(form, rows, macro, today), [form, rows, macro, today]);
  // Live validation gate (src/core/validate.ts). It reads only the rows and five form
  // fields (the title decides which ingredient is expected to dominate), so typing a method
  // step never re-runs it, and it reuses the macros computed above instead of resolving the
  // recipe again.
  const validation = useMemo(
    () =>
      validateRows(
        rows,
        { title: form.title, servings: form.servings, course: form.course, sourceKcalPerServing: form.sourceKcalPerServing, lists: form.lists },
        resolved,
        macro,
      ),
    [rows, form.title, form.servings, form.course, form.sourceKcalPerServing, form.lists, resolved, macro],
  );
  // House rules on the method and tips text (meat suggestions), merged into the gate's list.
  const methodValidation = useMemo(
    () => validateMethod(`${form.instructions}\n${editBodyAfter}`),
    [form.instructions, editBodyAfter],
  );
  // Errors listed in src/data/validation-allowlist.json for this recipe's slug are allowed,
  // as in scripts/validate-recipes.mjs; a new recipe's slug is its future file name.
  const allowSlug = useMemo(
    () => editSlug ?? recipeFilename(draft).replace(/^.*\//, '').replace(/\.md$/, ''),
    [editSlug, draft],
  );
  const allValidation = useMemo(
    () => ({
      errors: [...validation.errors, ...methodValidation.errors].filter((e) => !ALLOWED.has(`${allowSlug}|${e.code}`)),
      warnings: validation.warnings,
    }),
    [validation, methodValidation, allowSlug],
  );

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }
  function patchRow(id: string, patch: Partial<IngredientRow>) {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  const persist = (s: AuthSession) => {
    setSession(s);
    saveSession(s);
    notifyAuthChange(); // keep the header sign-in widget in sync
  };

  // Sign in with GitHub. Anyone may sign in; push access is enforced by GitHub
  // at commit time (and surfaced as a friendly message in handlePublish).
  async function handleSignIn() {
    if (!PROXY) {
      setAuthState('error');
      setAuthMsg('Sign-in needs the import Worker configured (PUBLIC_IMPORT_PROXY).');
      return;
    }
    setAuthState('checking');
    setAuthMsg('');
    try {
      persist(await signIn(PROXY));
      setAuthState('idle');
    } catch (err) {
      setAuthState('error');
      setAuthMsg(err instanceof Error ? err.message : String(err));
    }
  }

  // Return a session with a currently-valid access token, refreshing (and
  // persisting) when the stored one has expired.
  async function ensureFresh(current: AuthSession): Promise<AuthSession> {
    const fresh = await freshSession(PROXY, current, Date.now());
    if (fresh !== current) persist(fresh);
    return fresh;
  }

  /** Apply the house-rule auto-fixes to freshly parsed rows and the method. */
  function applyHouseRules(parsed: IngredientRow[], f: FormState) {
    const fixed = normalizeRows(parsed, f);
    setRows(fixed.rows);
    setAutoFixes(fixed.changes);
    if (fixed.changes.length) setIngredientsText(fixed.rows.map((r) => r.raw).join('\n'));
    if (fixed.instructions !== f.instructions) setForm((cur) => ({ ...cur, instructions: fixed.instructions }));
    if (fixed.course !== f.course) setForm((cur) => ({ ...cur, course: fixed.course }));
  }

  function parseIngredients() {
    if (!foodsLoaded) return; // matching needs the food DB
    // Re-parse, keeping match/weight/exclude edits for unchanged lines.
    applyHouseRules(reparseRows(ingredientsText, rows), form);
  }

  async function handleImport() {
    if (!PROXY || !foodsLoaded) return;
    setImportState('loading');
    setImportMsg('');
    try {
      const res = await fetch(`${PROXY}?url=${encodeURIComponent(importUrl)}`);
      if (!res.ok) throw new Error(`Proxy returned ${res.status}`);
      const html = await res.text();
      const extracted = extractRecipe(html, { sourceUrl: importUrl });
      if (!extracted) throw new Error('No recipe metadata found on that page.');
      const ingredientsText = extracted.ingredients.join('\n');
      const imported = formFromExtract(extracted);
      setForm(imported);
      setIngredientsText(ingredientsText);
      applyHouseRules(linesToRows(ingredientsText), imported);
      setImportState('idle');
    } catch (err) {
      setImportState('error');
      setImportMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handlePublish() {
    if (!session) return;
    setPublishState('saving');
    setPublishMsg('');
    try {
      // Stamp dates at publish time (not island mount). An edit keeps the
      // original createdAt and re-stamps updatedAt + computedAt to today; a
      // fresh recipe is born today.
      const stamp = new Date().toISOString().slice(0, 10);
      const isEdit = editSlug != null;
      const publishDraft = buildDraft(
        form,
        rows,
        macro,
        isEdit ? editCreatedAt ?? stamp : stamp,
        isEdit ? { computedAt: stamp, updatedAt: stamp } : {},
      );
      if (isEdit) {
        // Carry through fields the form doesn't manage so a save never strips
        // them (including any existing local `image`, kept if the re-fetch below
        // fails or there's nothing to re-fetch).
        Object.assign(publishDraft, editPreserved);
        publishDraft.bodyBefore = editBodyBefore;
        publishDraft.bodyAfter = editBodyAfter;
      }
      // An edit overwrites the original file (its path comes from the loaded
      // recipe data, so the slug stays stable even if the title changes); a
      // fresh recipe derives its filename from the title. The file id (not the
      // routing slug) names the committed hero image alongside it.
      const path = isEdit && editPath ? editPath : recipeFilename(publishDraft);
      const slug = path.replace(/^.*\//, '').replace(/\.md$/, '');
      const active = await ensureFresh(session);

      // Hero image: fetch the source image through the proxy and commit it so
      // the recipe points at a local, build-optimized asset rather than
      // hot-linking the source. Commit it BEFORE the markdown that references
      // it — `image()` validates the file exists at build. Best-effort: on any
      // failure keep the remote imageUrl fallback (and an edit's prior image).
      // An edit re-fetches only when the URL changed: an unchanged imageUrl on a
      // recipe that already has a local image keeps that image (Object.assign
      // above carried it) instead of re-downloading + re-committing every save.
      const imageUnchanged =
        isEdit && Boolean(publishDraft.image) && form.imageUrl.trim() === editImageUrl.trim();
      let imageNote = '';
      if (publishDraft.imageUrl && PROXY && !imageUnchanged) {
        try {
          const hero = await fetchAndCommitHeroImage({
            imageUrl: publishDraft.imageUrl,
            slug,
            proxy: PROXY,
            token: active.accessToken,
            repo: RECIPE_REPO,
            message: `${isEdit ? 'Update' : 'Add'} hero image: ${publishDraft.title}`,
          });
          if (hero) publishDraft.image = hero.frontmatterPath;
          else imageNote = 'Couldn’t save the hero image locally; using the source URL.';
        } catch {
          imageNote = 'Couldn’t save the hero image locally; using the source URL.';
        }
      }

      const file = {
        path,
        content: toRecipeMarkdown(publishDraft),
        message: `${isEdit ? 'Update' : 'Add'} recipe: ${publishDraft.title}`,
      };
      let result;
      try {
        result = await commitTextFile(active.accessToken, RECIPE_REPO, file);
      } catch (err) {
        // One reactive retry if the token was revoked/expired between checks.
        if (active.refreshToken && PROXY && err instanceof GitHubError && err.status === 401) {
          const refreshed = await refreshSession(PROXY, active.refreshToken);
          persist(refreshed);
          result = await commitTextFile(refreshed.accessToken, RECIPE_REPO, file);
        } else {
          throw err;
        }
      }
      setPublishState('done');
      // Optimistically reflect the change on the index/recipe pages until the
      // rebuild lands — the static site otherwise won't show it for ~a minute.
      // The optimistic card uses imageUrl (the local image is a build-time
      // asset), so a fresh recipe still shows its hero immediately.
      const committedSlug = isEdit && editSlug ? editSlug : slug;
      // Store the whole committed draft so the index card and the detail page can
      // render every edited field instantly until the rebuild lands.
      recordPending({
        slug: committedSlug,
        kind: isEdit ? 'edit' : 'create',
        committedAt: Date.now(),
        recipe: publishDraft,
        path: file.path,
      });
      // An edit is expected to overwrite; only warn when a NEW recipe collides.
      const collisionNote =
        result.updated && !isEdit ? 'Updated an existing recipe at the same slug.' : '';
      setPublishMsg([collisionNote, imageNote].filter(Boolean).join(' '));
    } catch (err) {
      setPublishState('error');
      if (err instanceof GitHubError && err.status === 403) {
        setPublishMsg(
          `No push access to ${RECIPE_REPO.owner}/${RECIPE_REPO.repo}. Confirm the GitHub App is installed on the repo and you have write access.`,
        );
      } else {
        setPublishMsg(err instanceof Error ? err.message : String(err));
      }
    }
  }

  const hasIngredient = rows.some((r) => !r.parsed.isGroupHeader);
  // In edit mode, wait for the recipe to load (editPath) so a failed load can't
  // commit the form to the wrong file.
  const editReady = editSlug == null || editPath != null;
  // A gate error (including a house-rule error) blocks the commit until it is fixed.
  const canPublish =
    draft.title.trim().length > 0 &&
    hasIngredient &&
    allValidation.errors.length === 0 &&
    publishState !== 'saving' &&
    editReady;

  return (
    <div className="font-body text-ink grid gap-6">
      {publishState === 'done' && (
        <PublishSuccessOverlay note={publishMsg} title={editSlug ? 'Saved!' : 'Published!'} />
      )}

      {editSlug && (
        <div className="rounded-2xl border border-spice/30 bg-spice/5 px-4 py-3 font-ui text-sm text-ink-soft">
          Editing <span className="font-semibold text-ink">{form.title || editSlug}</span> — saving
          overwrites the published recipe.
          {editError && (
            <span role="alert" className="mt-1 block text-band-bad">
              {editError}
            </span>
          )}
        </div>
      )}

      {PROXY && (
        <Card>
          <h2 className="font-display text-xl text-ink">Import from a link</h2>
          <div className="mt-3 flex flex-col sm:flex-row gap-3">
            <input
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="https://example.com/recipe"
              className={`${inputCls} flex-1`}
            />
            <button
              onClick={handleImport}
              disabled={!importUrl || importState === 'loading' || !foodsLoaded}
              className={primaryBtn}
            >
              {importState === 'loading' ? 'Fetching…' : 'Import'}
            </button>
          </div>
          {importState === 'error' && <Alert tone="bad">{importMsg}</Alert>}
          <p className="mt-2 text-xs text-ink-faint">Or just fill in the details below by hand.</p>
        </Card>
      )}

      <Card>
        <h2 className="font-display text-xl text-ink">Details</h2>
        <div className="mt-4 grid gap-4">
          <Field label="Title">
            <input value={form.title} onChange={(e) => setField('title', e.target.value)} className={inputCls} />
          </Field>
          <Field label="Description">
            <textarea
              value={form.description}
              onChange={(e) => setField('description', e.target.value)}
              rows={2}
              className={inputCls}
            />
          </Field>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Field label="Servings">
              <input
                type="number"
                min={1}
                value={form.servings || ''}
                onChange={(e) => setField('servings', Math.max(0, Math.floor(Number(e.target.value)) || 0))}
                className={inputCls}
              />
            </Field>
            <Field label="Prep (min)">
              <input type="number" min={0} value={form.prepMin ?? ''} onChange={(e) => setField('prepMin', intOrNull(e.target.value))} className={inputCls} />
            </Field>
            <Field label="Cook (min)">
              <input type="number" min={0} value={form.cookMin ?? ''} onChange={(e) => setField('cookMin', intOrNull(e.target.value))} className={inputCls} />
            </Field>
            <Field label="Category">
              <input value={form.category} onChange={(e) => setField('category', e.target.value)} className={inputCls} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Lists (comma-separated)">
              <input value={form.lists} onChange={(e) => setField('lists', e.target.value)} className={inputCls} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Cuisine">
              <input value={form.cuisine} onChange={(e) => setField('cuisine', e.target.value)} className={inputCls} />
            </Field>
            <Field label="Course">
              <input value={form.course} onChange={(e) => setField('course', e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Nutri-Score category">
            <select
              value={form.nutriCategory}
              onChange={(e) => setField('nutriCategory', e.target.value as NutriCategory)}
              className={inputCls}
            >
              <option value="general">General food — most recipes (incl. soups &amp; composite dishes)</option>
              <option value="beverage">Beverage — drinks, incl. milk &amp; plant-based drinks</option>
              <option value="fat-oil-nut-seed">Fats, oils, nuts &amp; seeds</option>
            </select>
          </Field>
          <p className="-mt-2 text-xs text-ink-faint">
            Nutri-Score grades drinks and fats with stricter, category-specific rules. Match it to the finished
            dish; leave it on “general” unless the recipe really is a drink or a fat/oil/nut product. (Alcoholic
            drinks over 1.2% are outside Nutri-Score.)
          </p>
          {form.nutriCategory === 'beverage' && (
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 font-ui text-sm text-ink-soft">
                <input
                  type="checkbox"
                  checked={form.nnsPresent}
                  onChange={(e) => setField('nnsPresent', e.target.checked)}
                />
                Contains a non-nutritive sweetener (stevia, sucralose, aspartame, …)
              </label>
              <label className="flex items-center gap-2 font-ui text-sm text-ink-soft">
                <input type="checkbox" checked={form.isWater} onChange={(e) => setField('isWater', e.target.checked)} />
                This drink is plain water (Nutri-Score grades it A)
              </label>
            </div>
          )}
          {form.nutriCategory === 'general' && (
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 font-ui text-sm text-ink-soft">
                <input type="checkbox" checked={form.isCheese} onChange={(e) => setField('isCheese', e.target.checked)} />
                The dish itself is a cheese (Nutri-Score keeps its protein score)
              </label>
              <label className="flex items-center gap-2 font-ui text-sm text-ink-soft">
                <input type="checkbox" checked={form.redMeat} onChange={(e) => setField('redMeat', e.target.checked)} />
                Red or processed meat is the main protein (caps the protein score)
              </label>
            </div>
          )}
          <Field label="Image URL">
            <input value={form.imageUrl} onChange={(e) => setField('imageUrl', e.target.value)} placeholder="https://…" className={inputCls} />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Source name">
              <input value={form.sourceName} onChange={(e) => setField('sourceName', e.target.value)} className={inputCls} />
            </Field>
            <Field label="Source URL">
              <input value={form.sourceUrl} onChange={(e) => setField('sourceUrl', e.target.value)} placeholder="https://…" className={inputCls} />
            </Field>
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-xl text-ink">Ingredients</h2>
          <button onClick={parseIngredients} disabled={!foodsLoaded} className={ghostBtn}>
            {rows.length ? 'Re-parse' : 'Parse'}
          </button>
        </div>
        {!foodsLoaded && (
          <p className="mt-1 text-xs text-ink-faint">
            {foodsError ? (
              <>
                Couldn’t load the food database.{' '}
                <button type="button" onClick={fetchFoods} className="underline hover:text-spice">
                  Retry
                </button>
              </>
            ) : (
              'Loading food database…'
            )}
          </p>
        )}
        <p className="mt-1 text-xs text-ink-faint">One ingredient per line, e.g. “1 cup red lentils, rinsed”.</p>
        <textarea
          value={ingredientsText}
          onChange={(e) => setIngredientsText(e.target.value)}
          rows={6}
          className={`${inputCls} mt-3 font-mono text-sm`}
          placeholder={'1 cup red lentils, rinsed\n2 cloves garlic, minced\n1 tbsp olive oil'}
        />

        {rows.length > 0 && (
          <div className="mt-5 grid gap-3">
            {rows.filter((r) => !r.parsed.isGroupHeader).map((row) => (
              <IngredientRowEditor key={row.id} row={row} onPatch={(p) => patchRow(row.id, p)} />
            ))}
          </div>
        )}
        {autoFixes.length > 0 && <AutoFixList changes={autoFixes} />}
        {rows.length > 0 && <ValidationList result={allValidation} />}
      </Card>

      <Card>
        <h2 className="font-display text-xl text-ink">Method</h2>
        <p className="mt-1 text-xs text-ink-faint">One step per line; numbered automatically.</p>
        <textarea
          value={form.instructions}
          onChange={(e) => setField('instructions', e.target.value)}
          rows={6}
          className={`${inputCls} mt-3`}
          placeholder={'Rinse the lentils.\nSimmer until soft.'}
        />
      </Card>

      <MacroPanel macro={macro} servings={form.servings} />
      <ScorePanel nutrition={draft.nutrition} />

      <div className="grid gap-3">
        {authState === 'error' && <Alert tone="bad">{authMsg}</Alert>}
        {publishState === 'error' && <Alert tone="bad">{publishMsg}</Alert>}
        <div className="flex items-center justify-end gap-3">
          {session ? (
            <button onClick={handlePublish} disabled={!canPublish} className={primaryBtn}>
              {publishState === 'saving'
                ? editSlug
                  ? 'Saving…'
                  : 'Publishing…'
                : editSlug
                  ? 'Save changes'
                  : 'Publish recipe'}
            </button>
          ) : (
            <button
              onClick={handleSignIn}
              disabled={authState === 'checking' || !PROXY}
              className={`${primaryBtn} inline-flex items-center gap-2`}
            >
              <GitHubMark />
              {authState === 'checking'
                ? 'Signing in…'
                : `Sign in with GitHub to ${editSlug ? 'save' : 'publish'}`}
            </button>
          )}
        </div>
        {allValidation.errors.length > 0 && (
          <p className="text-right text-xs text-band-bad">
            Fix the {allValidation.errors.length} data-check error{allValidation.errors.length === 1 ? '' : 's'} above to {editSlug ? 'save' : 'publish'}.
          </p>
        )}
        {!session && (
          <p className="text-right text-xs text-ink-faint">
            {PROXY
              ? 'Sign in to commit this recipe — it publishes straight to the archive.'
              : 'Sign-in needs the import Worker configured (PUBLIC_IMPORT_PROXY).'}
          </p>
        )}
      </div>
    </div>
  );
}

/* ---- sub-components ---- */

function IngredientRowEditor({
  row,
  onPatch,
}: {
  row: IngredientRow;
  onPatch: (patch: Partial<IngredientRow>) => void;
}) {
  const confidence = selectedConfidence(row);
  return (
    <div className="rounded-xl border border-line bg-paper/60 p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="font-ui text-sm text-ink">{row.raw}</span>
        <ConfidenceBadge confidence={confidence} />
      </div>
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-[1fr_7rem_8rem_auto] gap-2 items-center">
        <select
          value={row.selectedFdcId ?? ''}
          onChange={(e) => onPatch(selectMatch(row, e.target.value ? Number(e.target.value) : null))}
          className={`${inputCls} text-sm`}
        >
          <option value="">— no nutrition match —</option>
          {row.candidates
            .filter((c) => c.food.fdcId != null)
            .map((c) => (
              <option key={c.food.fdcId} value={c.food.fdcId}>
                {c.food.description}
              </option>
            ))}
        </select>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="number"
            min={0}
            value={row.grams ?? ''}
            onChange={(e) => onPatch({ grams: gramsOrNull(e.target.value) })}
            className={`${inputCls} text-sm`}
          />
          <span className="text-ink-faint">g</span>
        </label>
        <select
          value={row.cooking}
          onChange={(e) => onPatch({ cooking: e.target.value as CookingMethod, userSetCooking: true })}
          aria-label="Cooking method"
          title="How this ingredient is cooked — scores use the cooked, as-eaten state"
          className={`${inputCls} text-sm`}
        >
          {COOKING_METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-ink-soft whitespace-nowrap">
          <input
            type="checkbox"
            checked={row.excludeFromNutrition}
            onChange={(e) => onPatch({ excludeFromNutrition: e.target.checked })}
          />
          exclude
        </label>
        {starchFormsFor(row.selectedFdcId).length > 0 && (
          <label
            className="flex items-center gap-1.5 text-xs text-ink-soft whitespace-nowrap"
            title="How the starch is eaten, when that changes its GI: rolled into pasta and boiled, baked into a biscuit, or mashed"
          >
            eaten as
            <select
              className="rounded border border-line bg-paper px-1 py-0.5"
              value={row.starchForm ?? ''}
              onChange={(e) => onPatch({ starchForm: (e.target.value || null) as IngredientRow['starchForm'] })}
            >
              <option value="">as cooked</option>
              {starchFormsFor(row.selectedFdcId).map((f) => (
                <option key={f} value={f}>{STARCH_FORM_LABEL[f]}</option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

function MacroPanel({ macro, servings }: { macro: ReturnType<typeof computeNutrition>; servings: number }) {
  const p = macro.perServing;
  const rows: [string, string][] = [
    ['Energy', p.energyKcal != null ? `${p.energyKcal} kcal` : '—'],
    ['Protein', fmt(p.protein_g)],
    ['Carbs', fmt(p.carbs_g)],
    ['Available carb', fmt(p.availableCarb_g)],
    ['Fibre', fmt(p.fiber_g)],
    ['Sugar', fmt(p.sugar_g)],
    ['Fat', fmt(p.fat_g)],
    ['Sat. fat', fmt(p.satFat_g)],
    ['Sodium', p.sodium_mg != null ? `${p.sodium_mg} mg` : '—'],
  ];
  return (
    <Card>
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-xl text-ink">Per serving</h2>
        <span className="text-xs text-ink-faint">{servings} servings · estimates</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between border-b border-line/60 py-1">
            <dt className="text-sm text-ink-soft">{label}</dt>
            <dd className="font-ui text-sm text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {macro.missingDataCount > 0 && (
        <p className="mt-3 text-xs text-band-bad">
          {macro.missingDataCount} ingredient{macro.missingDataCount === 1 ? '' : 's'} need a match or weight to count
          toward nutrition.
        </p>
      )}
    </Card>
  );
}

function ScorePanel({ nutrition }: { nutrition: RecipeDraft['nutrition'] }) {
  if (!hasAnyScore(nutrition)) return null;
  return (
    <Card>
      <h2 className="font-display text-xl text-ink">Scores</h2>
      <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-3">
        {buildScoreDials(nutrition).map((d) => (
          <ScoreDial key={d.key} dial={d} />
        ))}
      </div>
      <p className="mt-3 text-xs text-ink-faint">
        All figures are estimates for comparison, not medical advice. The grade follows the Nutri-Score
        2023 method; the 1–10 nutrient balance is the NRF9.3 nutrient-density index (its sugar penalty
        counts free sugars). The carb-weighted GI tends to over-predict mixed-meal GI.
      </p>
    </Card>
  );
}

function ConfidenceBadge({ confidence }: { confidence: 'high' | 'medium' | 'low' | 'none' }) {
  const map = {
    high: 'bg-band-good/15 text-band-good',
    medium: 'bg-band-mid/15 text-band-mid',
    low: 'bg-band-bad/15 text-band-bad',
    none: 'bg-line text-ink-faint',
  } as const;
  return (
    <span className={`rounded-full px-2 py-0.5 font-ui text-[0.65rem] uppercase tracking-wide ${map[confidence]}`}>
      {confidence === 'none' ? 'unmatched' : confidence}
    </span>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-line bg-card p-5 sm:p-6">{children}</div>;
}

/** The GitHub mark, for the sign-in button. Decorative — the button text labels it. */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d={GITHUB_MARK_PATH} />
    </svg>
  );
}

/** Full-screen confirmation shown after a successful publish/save, just before
 *  the island redirects back to the recipe index. */
function PublishSuccessOverlay({ note, title = 'Published!' }: { note?: string; title?: string }) {
  return (
    <div
      role="alert"
      className="publish-overlay fixed inset-0 z-[60] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm"
    >
      <div className="publish-badge flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-line bg-card px-8 py-9 text-center shadow-2xl">
        <SuccessCheck />
        <div>
          <p className="font-display text-2xl text-ink">{title}</p>
          {note && <p className="mt-1 font-ui text-sm text-band-mid">{note}</p>}
          <p className="mt-1 font-ui text-sm text-ink-soft">Taking you back to your recipes…</p>
        </div>
      </div>
    </div>
  );
}

/** An animated tick — circle and check draw themselves in on mount. */
function SuccessCheck() {
  return (
    <svg viewBox="0 0 52 52" width="72" height="72" className="text-band-good" role="img" aria-label="Success">
      <circle
        className="publish-check-circle"
        cx="26"
        cy="26"
        r="24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      <path
        className="publish-check-mark"
        d="M15 27 l7.5 7.5 L37.5 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="font-ui text-xs uppercase tracking-wide text-ink-faint">{label}</span>
      {children}
    </label>
  );
}

/** Compact list of the validation gate's errors (first) and warnings for the draft. */
function ValidationList({ result }: { result: ValidationResult }) {
  const items = [
    ...result.errors.map((i) => ({ ...i, tone: 'error' as const })),
    ...result.warnings.map((i) => ({ ...i, tone: 'warning' as const })),
  ];
  if (!items.length) return null;
  return (
    <div className="mt-4 rounded-lg border border-line bg-paper/60 px-3 py-2">
      <p className="text-xs font-ui text-ink-soft">
        Data checks: {result.errors.length} error{result.errors.length === 1 ? '' : 's'}, {result.warnings.length} warning
        {result.warnings.length === 1 ? '' : 's'}
      </p>
      <ul className="mt-1 grid gap-0.5 text-xs">
        {items.map((i, k) => (
          <li key={k} className={i.tone === 'error' ? 'text-band-bad' : 'text-ink-faint'}>
            <span className="font-mono">{i.code}</span> {i.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the house rules changed on the last import / parse, for the author to review. */
function AutoFixList({ changes }: { changes: string[] }) {
  return (
    <div className="mt-4 rounded-lg border border-line bg-paper/60 px-3 py-2">
      <p className="text-xs font-ui text-ink-soft">
        Auto-fixed to the house rules: {changes.length} change{changes.length === 1 ? '' : 's'}
      </p>
      <ul className="mt-1 grid gap-0.5 text-xs text-ink-faint">
        {changes.map((c, k) => (
          <li key={k}>{c}</li>
        ))}
      </ul>
    </div>
  );
}

function Alert({ tone, children }: { tone: 'good' | 'bad'; children: React.ReactNode }) {
  const cls = tone === 'good' ? 'border-band-good/40 text-band-good' : 'border-band-bad/40 text-band-bad';
  return <div className={`mt-4 rounded-lg border bg-paper/60 px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

function fmt(g?: number): string {
  return g != null ? `${g} g` : '—';
}

/** Parse a number input to a non-negative integer, or null when blank/invalid. */
function intOrNull(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Parse a number input to a non-negative weight, or null when blank/invalid. */
function gramsOrNull(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const inputCls =
  'w-full rounded-lg border border-line-strong bg-paper px-3 py-2 text-ink outline-none focus:border-spice';
const primaryBtn =
  'rounded-full bg-ink px-5 py-2 font-ui text-sm font-semibold text-paper transition-colors hover:bg-spice disabled:opacity-40 disabled:hover:bg-ink';
const ghostBtn =
  'rounded-full border border-line-strong px-4 py-1.5 font-ui text-sm text-ink-soft transition-colors hover:border-spice hover:text-spice';
