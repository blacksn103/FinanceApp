/**
 * Seed categories for the budget.
 * Run with: npx tsx scripts/seed-categories.ts
 */
import 'dotenv/config';
import { db } from '../src/db';
import { budgets, categoryGroups, categories } from '../src/db/schema';

interface CategoryDef {
  name: string;
  type: 'income' | 'expense';
}

interface GroupDef {
  name: string;
  type: 'income' | 'expense';
  categories: string[];
}

const GROUPS: GroupDef[] = [
  // Income
  {
    name: 'Доходы',
    type: 'income',
    categories: [
      'Леша зарплата',
      'Леша дивы/бонусы',
      'Аренда квартиры',
      'Реклама в канале',
      'Жека зарплата',
    ],
  },
  // Expense groups
  {
    name: 'Общие, частые',
    type: 'expense',
    categories: [
      'Супермаркеты',
      'Дети: допы и обучение',
      'Терапия',
      'Дети одежда',
      'Общие рестораны',
      'Общие прочее',
      'Аптеки и медицина',
      'Покупки в дом и хоз расходы',
      'Подарки другим',
      'Парковки и платки',
      'Бензин и зарядки',
      'Такси, самокаты, транспорт',
      'Шарабара дети',
      'Подписки и приложения',
      'Общие развлечения',
      'Помощь родственникам',
      'Домашние вечеринки и праздники',
      'Мелкие расходы наличкой',
    ],
  },
  {
    name: 'Леша daily',
    type: 'expense',
    categories: [
      'Леша одежда',
      'Леша рестораны',
      'Леша спорт и обучение',
      'Леша прочее',
    ],
  },
  {
    name: 'Жека daily',
    type: 'expense',
    categories: [
      'Жека рестораны',
      'Жека одежда',
      'Жека красота',
      'Жека спорт и обучение',
      'Жека прочее',
    ],
  },
  {
    name: 'Monthly',
    type: 'expense',
    categories: [
      'Страховки monthly',
      'Аренда',
      'Интернет и мобильная связь',
      'Коммуналка',
      'Тетя Галя',
      'Школа',
      'Няня',
      'Ассистент',
    ],
  },
  {
    name: 'Общие редкие',
    type: 'expense',
    categories: [
      'Ремонт машины',
      'Прочие редкие',
      'Редкая медицина',
      'Страховки годовые',
      'Детям: покупки, лагерь',
      'Поездки, отпуска, билеты',
    ],
  },
  {
    name: 'Крупные + налоги',
    type: 'expense',
    categories: [
      'Налоги',
      'Инвестиции',
      'Крупные покупки',
    ],
  },
];

async function main() {
  // Find the first budget
  const allBudgets = await db.select().from(budgets);
  if (allBudgets.length === 0) {
    console.error('No budgets found');
    process.exit(1);
  }

  const budget = allBudgets[0];
  console.log(`Using budget: ${budget.name} (${budget.id})`);

  let groupOrder = 0;
  for (const groupDef of GROUPS) {
    // Create group
    const [group] = await db
      .insert(categoryGroups)
      .values({
        budgetId: budget.id,
        name: groupDef.name,
        type: groupDef.type,
        sortOrder: groupOrder++,
      })
      .returning();

    console.log(`  Group: ${group.name} (${group.id})`);

    // Create categories
    let catOrder = 0;
    for (const catName of groupDef.categories) {
      const [cat] = await db
        .insert(categories)
        .values({
          budgetId: budget.id,
          groupId: group.id,
          name: catName,
          type: groupDef.type,
          sortOrder: catOrder++,
        })
        .returning();

      console.log(`    Category: ${cat.name}`);
    }
  }

  console.log('\nDone! Created all category groups and categories.');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
