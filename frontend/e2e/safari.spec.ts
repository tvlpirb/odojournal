import { expect, test, type Page } from '@playwright/test'

async function stubAnalytics(page: Page): Promise<void> {
  await page.route('**/analytics/**', (route) =>
    route.fulfill({ status: 204 }),
  )
}

async function startLocalWorkspace(page: Page): Promise<void> {
  await stubAnalytics(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Use on this device' }).click()
  await page.getByRole('button', { name: 'Skip' }).click()
  await expect(
    page.getByRole('heading', { name: 'OdoJournal', level: 1 }),
  ).toBeVisible()
  const remindLater = page.getByRole('button', { name: 'Remind me later' })
  if (await remindLater.isVisible().catch(() => false)) {
    await remindLater.click()
    await page.getByRole('button', { name: /Dismiss for 7 days/ }).click()
  }
}

async function addFirstVehicle(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Add vehicle' }).click()
  await expect(
    page.getByRole('heading', { name: 'Add vehicle' }),
  ).toBeVisible()
  await page.locator('#vehicle-name').fill('Daily driver')
  await page.locator('#vehicle-make').fill('Honda')
  await page.locator('#vehicle-model').fill('Civic')
  await page.locator('#vehicle-year').fill('2020')
  await page.getByRole('button', { name: 'Save vehicle' }).click()
  await expect(
    page.getByRole('heading', { name: 'Maintenance templates' }),
  ).toBeVisible()
}

test('local workspace creates and persists a vehicle without API calls', async ({
  page,
}) => {
  const apiCalls: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/v1')) {
      apiCalls.push(path)
    }
  })

  await startLocalWorkspace(page)
  await addFirstVehicle(page)
  await page.goto('/vehicles')

  const vehicleName = page.locator('.vehicle-row__name', {
    hasText: 'Daily driver',
  })
  await expect(vehicleName).toBeVisible()
  await page.reload()
  await expect(vehicleName).toBeVisible()
  expect(apiCalls).toEqual([])
})

test('serves the shell and local records offline after the service worker installs', async ({
  page,
  context,
}) => {
  await startLocalWorkspace(page)
  await addFirstVehicle(page)
  await page.goto('/vehicles')

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.reload()
  await page.waitForFunction(
    () => Boolean(navigator.serviceWorker.controller),
  )
  const vehicleName = page.locator('.vehicle-row__name', {
    hasText: 'Daily driver',
  })
  await expect(vehicleName).toBeVisible()

  await context.setOffline(true)
  await page.reload()
  await expect(vehicleName).toBeVisible()
  await context.setOffline(false)
})

test('refreshes another open tab when local records change', async ({
  page,
  context,
}) => {
  await startLocalWorkspace(page)
  const second = await context.newPage()
  await stubAnalytics(second)
  await second.goto('/vehicles')
  await expect(
    second.getByRole('heading', { name: 'No vehicles yet', level: 2 }),
  ).toBeVisible()

  await addFirstVehicle(page)

  await expect(
    second.locator('.vehicle-row__name', { hasText: 'Daily driver' }),
  ).toBeVisible()
  await second.close()
})

test('opens the default vehicle fill-up form from a manifest shortcut', async ({
  page,
}) => {
  await startLocalWorkspace(page)
  await addFirstVehicle(page)
  await page.goto('/?add=fill-up')

  await expect(
    page.getByRole('heading', { name: 'Add fill-up' }),
  ).toBeVisible()
})

test('shows an actionable error when on-device storage is blocked', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('odojournal.workspace', 'local')
    localStorage.removeItem('odojournal.onboarding.v1')
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      get: () => undefined,
    })
  })

  await page.goto('/')

  await expect(
    page.getByRole('heading', { name: 'Couldn’t open on-device storage' }),
  ).toBeVisible()
  await expect(page.getByRole('alert')).toContainText(
    /Private browsing or blocked site data/i,
  )
  await expect(
    page.getByRole('button', { name: 'Try again' }),
  ).toBeVisible()
})

test('form fields stay inside the viewport and readable', async ({
  page,
}) => {
  await startLocalWorkspace(page)
  await page.goto('/vehicles/new')
  const name = page.locator('#vehicle-name')
  await expect(name).toBeVisible()
  await name.focus()

  const state = await page.evaluate(() => {
    const content = document.querySelector('.shell__content')
    return {
      contentOverflow:
        content !== null && content.scrollWidth > content.clientWidth + 1,
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }
  })
  expect(state.contentOverflow).toBe(false)
  expect(state.pageOverflow).toBe(false)

  if (await page.evaluate(() => CSS.supports('-webkit-touch-callout', 'none'))) {
    const fontSize = await name.evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).fontSize),
    )
    expect(fontSize).toBeGreaterThanOrEqual(16)
  }
})

test('exports a Fuelio CSV download', async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === 'webkit-ios',
    'Mobile WebKit does not expose desktop download events',
  )
  await startLocalWorkspace(page)
  await addFirstVehicle(page)
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Data' }).click()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export Fuelio CSV' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('odojournal-fuelio-export.csv')
})
