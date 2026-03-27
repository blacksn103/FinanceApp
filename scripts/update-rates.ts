import { updateRatesForMonth, getRatesForMonth } from '../src/lib/exchange-rates';

async function main() {
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  console.log('Updating rates for', month);

  await updateRatesForMonth(month);
  const rates = await getRatesForMonth(month);
  console.log('Rates:', rates);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
