const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

function loadEnvCredentials() {
  const envPath = path.join(__dirname, '..', '.env');
  const fileEnv = {};
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (match) fileEnv[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
  const username = process.env.TEST_USERNAME || fileEnv.TEST_USERNAME;
  const password = process.env.TEST_PASSWORD || fileEnv.TEST_PASSWORD;
  if (!username || !password) {
    throw new Error('TEST_USERNAME and TEST_PASSWORD must be set in environment or .env');
  }
  return { username, password };
}

const { username: TEST_USERNAME, password: TEST_PASSWORD } = loadEnvCredentials();

test.describe('Chess for Kiddos E2E Tests', () => {
  async function clickSquare(page, sq) {
    const boardLoc = page.locator('#board cg-board');
    await boardLoc.scrollIntoViewIfNeeded();
    const box = await boardLoc.boundingBox();
    expect(box).not.toBeNull();
    const fileIdx = 'abcdefgh'.indexOf(sq[0]);
    const rankIdx = 8 - Number(sq[1]);
    await boardLoc.click({
      position: {
        x: box.width * ((fileIdx + 0.5) / 8),
        y: box.height * ((rankIdx + 0.5) / 8),
      },
    });
  }

  test('should reject invalid login and allow valid login', async ({ page }) => {
    await page.goto('/');

    // Login screen should be visible
    await expect(page.locator('#loginOverlay')).toBeVisible();
    await expect(page.locator('#gameContainer')).toBeHidden();

    // Try wrong credentials
    await page.fill('#usernameInput', 'wrong');
    await page.fill('#passwordInput', 'wrong');
    await page.click('#loginBtn');
    await expect(page.locator('#loginError')).toContainText('Oops! Wrong username or password.');

    // Try valid credentials from env
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');

    // Game container and board should appear
    await expect(page.locator('#gameContainer')).toBeVisible();
    await expect(page.locator('#board.cg-wrap')).toBeVisible();
    await expect(page.locator('#board cg-board')).toBeVisible();

    // Reloading with valid token keeps the session authenticated via backend check
    await page.reload();
    await expect(page.locator('#gameContainer')).toBeVisible();
    await expect(page.locator('#loginOverlay')).toBeHidden();

    // Tampering with stored token fails backend verification on reload
    await page.evaluate(() => {
      localStorage.setItem('chess_kiddos_auth_token', '0'.repeat(64));
      sessionStorage.removeItem('chess_kiddos_auth_token');
    });
    await page.reload();
    await expect(page.locator('#loginError')).toContainText('Session expired. Please log in again.');
    await expect(page.locator('#loginOverlay')).toBeVisible();
    await expect(page.locator('#gameContainer')).toBeHidden();
  });

  test('should automatically play a Black AI move after the user moves White, and never move White', async ({ page }) => {
    await page.goto('/');

    // Log in
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');
    await expect(page.locator('#gameContainer')).toBeVisible();
    await expect(page.locator('#board cg-board')).toBeVisible();

    const getPieces = (selector) =>
      page.locator(selector).evaluateAll(els =>
        els
          .map(el => {
            const cls = el.className
              .split(/\s+/)
              .filter(c => c && c !== 'anim' && c !== 'dragging' && c !== 'fading')
              .sort()
              .join(' ');
            return `${cls}@${el.style.transform}`;
          })
          .sort()
      );

    const initialAll = await getPieces('cg-board piece');
    const initialWhite = await getPieces('cg-board piece.white');
    const initialBlack = await getPieces('cg-board piece.black');

    // Clicking AI Move on White's turn must NOT move any White piece
    await page.click('#aiMoveBtn');
    await expect(page.locator('#messageBox')).toHaveText("It's your turn! Move a white piece.");
    expect(await getPieces('cg-board piece')).toEqual(initialAll);

    // User plays White pawn e2 -> e4 by clicking e2 then e4
    const boardBox = await page.locator('#board cg-board').boundingBox();
    expect(boardBox).not.toBeNull();
    const e2x = boardBox.x + boardBox.width * (4.5 / 8);
    const e2y = boardBox.y + boardBox.height * (6.5 / 8);
    const e4x = boardBox.x + boardBox.width * (4.5 / 8);
    const e4y = boardBox.y + boardBox.height * (4.5 / 8);

    await page.mouse.click(e2x, e2y);
    await page.mouse.click(e4x, e4y);

    // Without clicking #aiMoveBtn, robot automatically plays a Black move
    await expect(page.locator('#messageBox')).toHaveText('I played a move. Your turn!', { timeout: 10000 });
    await expect(page.locator('cg-board piece.anim')).toHaveCount(0);

    const afterWhite = await getPieces('cg-board piece.white');
    const afterBlack = await getPieces('cg-board piece.black');

    // Only the user's single White move (e2 -> e4) happened; AI did not touch White
    const movedWhite = afterWhite.filter(p => !initialWhite.includes(p));
    expect(movedWhite).toHaveLength(1);

    // Exactly one Black piece moved automatically
    const movedBlack = afterBlack.filter(p => !initialBlack.includes(p));
    expect(movedBlack).toHaveLength(1);
  });

  test('should support Teach Me, Hint, Puzzle, and New Game buttons', async ({ page }) => {
    await page.goto('/');
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');

    // Teach Me
    await page.click('#teachBtn');
    await expect(page.locator('#messageBox')).not.toHaveText('Thinking...', { timeout: 15000 });
    await expect(page.locator('#messageBox')).not.toHaveText('Coach is sleeping. Try again.');

    // Hint
    await page.click('#hintBtn');
    await expect(page.locator('#messageBox')).not.toHaveText('Looking for a hint...', { timeout: 15000 });
    await expect(page.locator('#messageBox')).not.toHaveText('No hints right now.');

    // Puzzle
    await page.click('#puzzleBtn');
    await expect(page.locator('#messageBox')).not.toHaveText('Loading puzzle...', { timeout: 15000 });
    await expect(page.locator('#messageBox')).not.toHaveText('Puzzle service unavailable.');

    // New Game
    await page.click('#newGameBtn');
    await expect(page.locator('#messageBox')).toHaveText('New game! Good luck.');
  });

  test('should render Pokemon avatars for all 12 chess piece types', async ({ page, request }) => {
    const pieces = [
      { role: 'pawn', count: 8 },
      { role: 'rook', count: 2 },
      { role: 'knight', count: 2 },
      { role: 'bishop', count: 2 },
      { role: 'queen', count: 1 },
      { role: 'king', count: 1 },
    ];

    for (const { role } of pieces) {
      for (const color of ['white', 'black']) {
        const res = await request.get(`/assets/${role}-${color}.png`);
        expect(res.status()).toBe(200);
        expect(res.headers()['content-type']).toContain('image/png');
      }
    }

    await page.goto('/');
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');
    await expect(page.locator('#board.cg-wrap')).toBeVisible();

    for (const { role, count } of pieces) {
      for (const color of ['white', 'black']) {
        const locator = page.locator(`#board.cg-wrap piece.${role}.${color}`);
        await expect(locator).toHaveCount(count);
        const bg = await locator.first().evaluate(el => getComputedStyle(el).backgroundImage);
        expect(bg).toContain(`${role}-${color}.png`);
      }
    }

    await expect(page.locator('#pieceLegend')).toBeVisible();
    await expect(page.locator('#pieceLegend')).toContainText('Gyarados / Onix');
    await expect(page.locator('#pieceLegend')).toContainText('Ralts / Mismagius');
    const boardBox = await page.locator('#board').boundingBox();
    expect(boardBox).not.toBeNull();
    expect(boardBox.width).toBeGreaterThanOrEqual(500);
    const legendImages = page.locator('#pieceLegend img');
    await expect(legendImages).toHaveCount(12);
    const allLoaded = await legendImages.evaluateAll(imgs =>
      imgs.every(img => img.complete && img.naturalWidth > 0)
    );
    expect(allLoaded).toBe(true);

    await page.locator('#board').screenshot({
      path: 'test-results/board-pokemon-ralts-v2.png',
    });
    await page.locator('#gameContainer').screenshot({
      path: 'test-results/game-pokemon-ralts-v2.png',
    });
  });

  test('should show a temporary celebration popup animation on checkmate', async ({ page }) => {
    await page.route('**/puzzle', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
          goal: 'Mate in 1',
          hint: 'Move your Gyarados rook to the top row!',
        }),
      });
    });

    await page.goto('/');
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');
    await expect(page.locator('#board cg-board')).toBeVisible();

    await page.click('#puzzleBtn');
    await expect(page.locator('#messageBox')).toHaveText('Move your Gyarados rook to the top row!');

    const boardBox = await page.locator('#board cg-board').boundingBox();
    expect(boardBox).not.toBeNull();
    // Move White Rook e1 -> e8 for checkmate
    const e1x = boardBox.x + boardBox.width * (4.5 / 8);
    const e1y = boardBox.y + boardBox.height * (7.5 / 8);
    const e8x = boardBox.x + boardBox.width * (4.5 / 8);
    const e8y = boardBox.y + boardBox.height * (0.5 / 8);

    await page.mouse.click(e1x, e1y);
    await page.mouse.click(e8x, e8y);

    await expect(page.locator('#messageBox')).toHaveText('Checkmate! You win!');
    await expect(page.locator('#celebrationOverlay')).toBeVisible();
    await expect(page.locator('#celebrationTitle')).toContainText('CHECKMATE! YOU WIN!');
    await expect(page.locator('#celebrationAvatar')).toHaveAttribute('src', /king-white\.png/);
    expect(await page.locator('#celebrationConfetti .confetti-piece').count()).toBeGreaterThan(0);

    // Wait briefly for the pop-in animation to settle, then screenshot
    await page.waitForTimeout(350);
    await page.screenshot({
      path: 'test-results/checkmate-celebration.png',
    });

    // Celebration overlay automatically fades and hides cleanly
    await expect(page.locator('#celebrationOverlay')).toBeHidden({ timeout: 4000 });
  });

  test('should show board-accurate Pokemon hints with visual arrows and clear them after moving', async ({ page }) => {
    await page.route('**/puzzle', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
          goal: 'Mate in 1',
          hint: 'Move your Gyarados rook to the top row!',
        }),
      });
    });

    await page.goto('/');
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');
    await expect(page.locator('#board cg-board')).toBeVisible();

    // Load Mate-in-1 board and request Hint
    await page.click('#puzzleBtn');
    await expect(page.locator('#messageBox')).toHaveText('Move your Gyarados rook to the top row!');

    await page.click('#hintBtn');
    const hintItems = page.locator('#messageBox .hint-item');
    await expect(hintItems.first()).toBeVisible({ timeout: 15000 });

    const firstHintText = await hintItems.first().innerText();
    expect(firstHintText).toContain('Gyarados (Rook)');
    expect(firstHintText).toContain('e1 → e8');
    expect(firstHintText).not.toContain('Black is in');
    expect(firstHintText).not.toMatch(/\b[KQRBN][a-h][1-8]\b/);

    // Visual arrow rendered on board
    const arrowParts = page.locator('#board svg.cg-shapes g > *');
    await expect(arrowParts).not.toHaveCount(0);

    await page.locator('#gameContainer').screenshot({
      path: 'test-results/hint-arrows.png',
    });

    // Clicking New Game clears hint arrows
    await page.click('#newGameBtn');
    await expect(arrowParts).toHaveCount(0);

    // Hint on starting board mentions White Pokémon pieces and draws arrows
    await page.click('#hintBtn');
    await expect(hintItems.first()).toBeVisible({ timeout: 15000 });
    const startHintText = await page.locator('#messageBox').innerText();
    expect(startHintText).toMatch(/Pichu \(Pawn\)|Rapidash \(Knight\)/);
    await expect(arrowParts).not.toHaveCount(0);
  });

  test('should support Adventure Map scenery, Pokémon stories, 2-stage hints, 4 levels, and stars', async ({ page }) => {
    await page.goto('/');
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');
    await expect(page.locator('#board cg-board')).toBeVisible();

    // Mixed Adventure Map scenery & Classic toggle
    await expect(page.locator('#boardStage')).toHaveClass(/map-theme/);
    await expect(page.locator('#boardScenery .terrain-sq')).toHaveCount(64);
    expect(await page.locator('#boardScenery .terrain-sq.biome-mountain').count()).toBeGreaterThan(0);
    expect(await page.locator('#boardScenery .terrain-sq.biome-forest').count()).toBeGreaterThan(0);
    expect(await page.locator('#boardScenery .terrain-sq.biome-ocean').count()).toBeGreaterThan(0);
    expect(await page.locator('#boardScenery .terrain-decal').count()).toBeGreaterThan(0);
    // Starting White Queen on d1 hides its decal; empty d3 keeps its decal visible
    await expect(page.locator('#boardScenery .terrain-sq[data-sq="d1"]')).toHaveClass(/has-piece/);
    await expect(page.locator('#boardScenery .terrain-sq[data-sq="d3"]')).not.toHaveClass(/has-piece/);

    await page.click('#boardThemeBtn');
    await expect(page.locator('#boardStage')).not.toHaveClass(/map-theme/);
    await expect(page.locator('#boardThemeBtn')).toContainText('Classic Board');
    await page.click('#boardThemeBtn');
    await expect(page.locator('#boardStage')).toHaveClass(/map-theme/);
    await expect(page.locator('#boardThemeBtn')).toContainText('Map Board');

    for (const level of ['easy', 'medium', 'challenging', 'hard']) {
      await expect(page.locator(`.level-btn[data-level="${level}"]`)).toBeVisible();
    }
    await expect(page.locator('#puzzleStars')).toHaveText('⭐ 0 / 36 solved');

    // Switch to Hard (Mate in 2) -> shows Pokémon Story without tactical clue yet
    await page.click('.level-btn[data-level="hard"]');
    await expect(page.locator('#puzzleLevelDesc')).toContainText('Hard #1/9');
    await expect(page.locator('#messageBox')).toContainText('Climbing Mt. Moon');
    await expect(page.locator('#messageBox')).toContainText('Mate in 2');
    await expect(page.locator('#messageBox')).not.toContainText('Story Clue:');

    // Wrong move gently undoes itself
    await clickSquare(page, 'g1');
    await clickSquare(page, 'h1');
    await expect(page.locator('#messageBox')).toContainText('Good try!');
    await page.waitForTimeout(700);

    // Progressive Hint Tap 1 -> Story Clue only (0 arrows)
    const arrowParts = page.locator('#board svg.cg-shapes g > *');
    await page.click('#hintBtn');
    await expect(page.locator('#messageBox')).toContainText('Story Clue:');
    await expect(arrowParts).toHaveCount(0);

    // Progressive Hint Tap 2 -> Exact green arrow + move instruction
    await page.click('#hintBtn');
    const hintItem = page.locator('#messageBox .hint-item').first();
    await expect(hintItem).toBeVisible();
    await expect(hintItem).toContainText('b5 → b7');
    await expect(arrowParts).not.toHaveCount(0);

    // Play move 1 (b5 -> b7), watch scripted Black reply (g7 -> g8), then finish (a6 -> a8)
    await clickSquare(page, 'b5');
    await clickSquare(page, 'b7');
    await expect(page.locator('#messageBox')).toHaveText('Awesome! Now make the finishing move!', { timeout: 5000 });

    await clickSquare(page, 'a6');
    await clickSquare(page, 'a8');
    await expect(page.locator('#celebrationOverlay')).toBeVisible();
    await expect(page.locator('#celebrationTitle')).toContainText('CHECKMATE! YOU WIN!');
    await expect(page.locator('#puzzleStars')).toHaveText('⭐ 1 / 36 solved');

    // Switch to Challenging (2-move Knight Fork)
    await page.click('.level-btn[data-level="challenging"]');
    await expect(page.locator('#puzzleLevelDesc')).toContainText('Challenging #1/9');
    await expect(page.locator('#messageBox')).toContainText('Castle Gate Fork');
    await expect(page.locator('#messageBox')).toContainText('Win the Rook');

    await clickSquare(page, 'b5');
    await clickSquare(page, 'c7');
    await expect(page.locator('#messageBox')).toHaveText('Awesome! Now make the finishing move!', { timeout: 5000 });

    await clickSquare(page, 'c7');
    await clickSquare(page, 'a8');
    await expect(page.locator('#celebrationOverlay')).toBeVisible();
    await expect(page.locator('#celebrationTitle')).toContainText('PUZZLE SOLVED! ⭐');
    await expect(page.locator('#puzzleStars')).toHaveText('⭐ 2 / 36 solved');
  });

  test('should support 2 Players mode, selectable Bot levels, and Puzzle Chapters index navigation', async ({ page }) => {
    await page.goto('/');
    await page.fill('#usernameInput', TEST_USERNAME);
    await page.fill('#passwordInput', TEST_PASSWORD);
    await page.click('#loginBtn');
    await expect(page.locator('#board cg-board')).toBeVisible();

    // Defaults: vs Robot + Gentle level
    await expect(page.locator('.mode-btn[data-mode="bot"]')).toHaveClass(/active/);
    await expect(page.locator('#botLevelGroup')).toBeVisible();
    await expect(page.locator('.bot-level-btn[data-bot-level="beginner"]')).toHaveClass(/active/);

    // Switch to 2 Players mode -> hides bot levels & allows human moves for both White and Black
    await page.click('.mode-btn[data-mode="pvp"]');
    await expect(page.locator('.mode-btn[data-mode="pvp"]')).toHaveClass(/active/);
    await expect(page.locator('#botLevelGroup')).toBeHidden();

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#messageBox')).toHaveText("Black's turn! (Team Gengar)");
    await page.waitForTimeout(500);
    await expect(page.locator('#messageBox')).toHaveText("Black's turn! (Team Gengar)");

    // Hints work for Black in 2 Players mode too
    await page.click('#hintBtn');
    await expect(page.locator('#messageBox .hint-item').first()).toBeVisible({ timeout: 15000 });
    const blackHintText = await page.locator('#messageBox').innerText();
    expect(blackHintText).toMatch(/Gastly \(Pawn\)|Zebstrika \(Knight\)/);

    // Human plays Black move e7 -> e5
    await clickSquare(page, 'e7');
    await clickSquare(page, 'e5');
    await expect(page.locator('#messageBox')).toHaveText("White's turn! (Team Raichu)");

    // Switch back to vs Robot, select Easy bot level, and verify /ai-move receives level="easy"
    await page.click('.mode-btn[data-mode="bot"]');
    await expect(page.locator('#botLevelGroup')).toBeVisible();
    await page.click('.bot-level-btn[data-bot-level="easy"]');
    await expect(page.locator('.bot-level-btn[data-bot-level="easy"]')).toHaveClass(/active/);
    await page.click('#newGameBtn');
    await expect(page.locator('#messageBox')).toHaveText('New game! Good luck.');

    const aiReqPromise = page.waitForRequest(
      req => req.url().includes('/ai-move') && req.method() === 'POST'
    );
    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    const aiReq = await aiReqPromise;
    expect(aiReq.postDataJSON().level).toBe('easy');
    await expect(page.locator('#messageBox')).toHaveText('I played a move. Your turn!', { timeout: 10000 });

    // Puzzle Chapters index displays all 9 titled Easy chapters with unfinished stars
    await expect(page.locator('#chapterHeading')).toHaveText('📖 Easy Chapters (0/9 ⭐)');
    const chapters = page.locator('#puzzleChapterList .chapter-btn');
    await expect(chapters).toHaveCount(9);
    const ch4 = page.locator('#puzzleChapterList .chapter-btn[data-puzzle-id="easy-4"]');
    await expect(ch4).toContainText('4. The Wandering Shadow');
    await expect(ch4).toContainText('☆');

    // Jump directly to Chapter 4 and solve it -> star turns gold & level progress updates to 1/9
    await ch4.click();
    await expect(page.locator('#puzzleLevelDesc')).toContainText('Easy #4/9');
    await expect(page.locator('#messageBox')).toContainText('The Wandering Shadow');

    await clickSquare(page, 'd2');
    await clickSquare(page, 'd5');
    await expect(page.locator('#celebrationOverlay')).toBeVisible();
    await expect(page.locator('#celebrationTitle')).toContainText('PUZZLE SOLVED! ⭐');
    await expect(ch4).toHaveClass(/solved/);
    await expect(ch4).toContainText('⭐');
    await expect(page.locator('[data-level-progress="easy"]')).toHaveText('1/9');
    await expect(page.locator('#chapterHeading')).toHaveText('📖 Easy Chapters (1/9 ⭐)');

    // Next Unfinished jumps to an unfinished chapter (#5 Cliffside Ambush)
    await page.click('#nextUnsolvedBtn');
    await expect(page.locator('#puzzleLevelDesc')).toContainText('Easy #5/9');
    await expect(page.locator('#messageBox')).toContainText('Cliffside Ambush');
    await expect(page.locator('#puzzleChapterList .chapter-btn[data-puzzle-id="easy-5"]')).toHaveClass(/current/);
  });
});
