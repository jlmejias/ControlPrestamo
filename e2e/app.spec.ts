import { expect, test } from '@playwright/test'

test('un pago incompleto queda pendiente y un pago mayor abona al capital', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Resumen del préstamo' })).toBeVisible()
  await page.getByRole('link', { name: 'Registrar pago' }).click()
  await expect(page.getByRole('heading', { name: 'Registrar pago' })).toBeVisible()

  const amount = page.getByLabel('Pago total realizado')
  await amount.fill('100000')
  await page.getByRole('button', { name: 'Revisar y guardar' }).click()
  await expect(page.getByRole('heading', { name: 'Confirmar pago' })).toBeVisible()
  await expect(page.getByText('Pendiente de esta cuota')).toBeVisible()
  await page.getByRole('button', { name: 'Cancelar' }).click()

  await amount.fill('300000')
  await page.getByRole('button', { name: 'Revisar y guardar' }).click()
  await expect(page.getByRole('heading', { name: 'Confirmar pago' })).toBeVisible()
  await expect(page.getByText('Se va a intereses')).toBeVisible()
  await expect(page.getByText('Se va a capital')).toBeVisible()
  await expect(page.getByText('Pendiente de esta cuota')).toHaveCount(0)
})

for (const [strategy, explanation] of [
  ['recalculate', 'reduce el monto de las cuotas restantes'],
  ['reduce-term', 'puede acortar el plazo'],
] as const) {
  test('muestra el valor hoy de la última cuota pendiente con ' + strategy, async ({ page }) => {
    const state = {
      version: 1,
      config: { principal: 120000, annualRate: 0, years: 1, startDate: '2026-01-01', strategy },
      payments: Array.from({ length: 11 }, (_, index) => ({
        id: String(index + 1),
        period: index + 1,
        date: '2026-' + String(index + 1).padStart(2, '0') + '-01',
        amount: 10000,
        manualExtra: 0,
        note: '',
      })),
    }
    await page.addInitScript((loan) => {
      localStorage.setItem('control-prestamo:v1', JSON.stringify(loan))
    }, state)
    await page.goto('/amortizacion')

    const table = page.getByRole('table')
    const last = table.getByRole('row').last()
    const valueColumn = await table.getByRole('columnheader', { name: 'Valor hoy' }).evaluate((cell: HTMLTableCellElement) => cell.cellIndex)
    await expect(last).toHaveAttribute('aria-current', 'step')
    await expect(last.getByRole('cell').nth(valueColumn)).toHaveText(/10\s*000,00/)
    await expect(last.getByRole('cell').last()).toHaveText('Proyectado')
    await expect(page.getByText(explanation, { exact: false })).toBeVisible()
  })
}
