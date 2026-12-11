import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import type { SeedItemInput } from "@/lib/seed";
import { DOMAINS } from "@/lib/constants";

function daysFromNow(n: number, h = 9, m = 0) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(h, m, 0, 0);
  return d;
}

export const Route = createFileRoute("/api/seed")({
  server: {
    handlers: {
      // POST /api/seed — seeds demo data for testing and hosted demos
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        // Check if data already exists
        const existingDomains = await db.domain.count();
        if (existingDomains > 0) {
          return bad("Data already exists. Reset the database first.", 409);
        }

        // Seed canonical 4 domains
        const domainMap: Record<string, string> = {};
        for (const dom of DOMAINS) {
          const d = await db.domain.create({
            data: {
              key: dom.key,
              name: dom.name,
              description: dom.description,
              icon: dom.icon,
              color: dom.color,
              accent: dom.accent,
              order: dom.order,
            },
          });
          domainMap[dom.key] = d.id;
        }

        // Seed projects
        const projects = await Promise.all([
          db.project.create({
            data: {
              name: "Japan Trip 2025",
              description: "Two-week adventure across Tokyo, Kyoto, and Osaka.",
              color: "#f43f5e",
              icon: "Plane",
              domainId: domainMap.life,
              status: "active",
              progress: 35,
              targetDate: daysFromNow(120),
            },
          }),
          db.project.create({
            data: {
              name: "Health Transformation",
              description: "Build strength, improve sleep, and run a half-marathon.",
              color: "#f43f5e",
              icon: "HeartPulse",
              domainId: domainMap.life,
              status: "active",
              progress: 55,
              targetDate: daysFromNow(200),
            },
          }),
          db.project.create({
            data: {
              name: "Launch Startup",
              description: "Ship the MVP and get first 100 paying customers.",
              color: "#f59e0b",
              icon: "Rocket",
              domainId: domainMap.work,
              status: "active",
              progress: 20,
              targetDate: daysFromNow(90),
            },
          }),
          db.project.create({
            data: {
              name: "Get out of Debt",
              description: "Pay off credit card and student loans.",
              color: "#10b981",
              icon: "TrendingDown",
              domainId: domainMap.finance,
              status: "active",
              progress: 40,
              targetDate: daysFromNow(300),
            },
          }),
          db.project.create({
            data: {
              name: "Read 24 Books",
              description: "Two books a month for a year.",
              color: "#3b82f6",
              icon: "BookOpen",
              domainId: domainMap.growth,
              status: "active",
              progress: 50,
              targetDate: daysFromNow(180),
            },
          }),
        ]);
        const pmap: Record<string, string> = {};
        projects.forEach((p) => {
          pmap[p.name] = p.id;
        });

        async function item(data: SeedItemInput) {
          const { metadata, ...rest } = data;
          const serializedMetadata =
            typeof metadata === "string"
              ? metadata
              : metadata
                ? JSON.stringify(metadata)
                : undefined;
          return db.item.create({
            data: {
              ...rest,
              ...(serializedMetadata !== undefined ? { metadata: serializedMetadata } : {}),
            },
          });
        }

        // Tasks
        await item({
          type: "task",
          title: "Book flights to Tokyo",
          domainId: domainMap.life,
          projectId: pmap["Japan Trip 2025"],
          status: "active",
          priority: 3,
          dueDate: daysFromNow(7),
          metadata: { estimate: "2h" },
        });
        await item({
          type: "task",
          title: "Research JR Pass options",
          domainId: domainMap.life,
          projectId: pmap["Japan Trip 2025"],
          status: "active",
          priority: 2,
          dueDate: daysFromNow(10),
        });
        await item({
          type: "task",
          title: "Morning run 5km",
          domainId: domainMap.life,
          projectId: pmap["Health Transformation"],
          status: "active",
          priority: 2,
          dueDate: daysFromNow(1),
        });
        await item({
          type: "task",
          title: "Finish landing page copy",
          domainId: domainMap.work,
          projectId: pmap["Launch Startup"],
          status: "active",
          priority: 4,
          dueDate: daysFromNow(2),
        });
        await item({
          type: "task",
          title: "Set up Stripe billing",
          domainId: domainMap.work,
          projectId: pmap["Launch Startup"],
          status: "active",
          priority: 3,
          dueDate: daysFromNow(5),
        });
        await item({
          type: "task",
          title: "Pay credit card bill",
          domainId: domainMap.finance,
          projectId: pmap["Get out of Debt"],
          status: "active",
          priority: 4,
          dueDate: daysFromNow(3),
          metadata: { amount: 850 },
        });
        await item({
          type: "task",
          title: "Grocery: oats, eggs, spinach, bananas",
          domainId: domainMap.life,
          status: "active",
          priority: 2,
          dueDate: daysFromNow(1),
          content: "Weekly grocery run",
        });
        await item({
          type: "task",
          title: "Replace HVAC filter",
          domainId: domainMap.life,
          status: "active",
          priority: 1,
          dueDate: daysFromNow(6),
        });

        // Habits
        const medHabit = await item({
          type: "habit",
          title: "Meditate 10 minutes",
          domainId: domainMap.life,
          status: "active",
          metadata: { cadence: "daily", target: 10, unit: "min", streak: 4 },
        });
        const runHabit = await item({
          type: "habit",
          title: "Run / Walk 5km",
          domainId: domainMap.life,
          status: "active",
          metadata: { cadence: "daily", target: 5, unit: "km", streak: 2 },
        });
        const readHabit = await item({
          type: "habit",
          title: "Read 20 pages",
          domainId: domainMap.growth,
          status: "active",
          projectId: pmap["Read 24 Books"],
          metadata: { cadence: "daily", target: 20, unit: "pages", streak: 6 },
        });
        const waterHabit = await item({
          type: "habit",
          title: "Drink 2L water",
          domainId: domainMap.life,
          status: "active",
          metadata: { cadence: "daily", target: 2, unit: "L", streak: 9 },
        });
        const writeHabit = await item({
          type: "habit",
          title: "Morning pages",
          domainId: domainMap.life,
          status: "active",
          metadata: { cadence: "daily", target: 1, unit: "entry", streak: 3 },
        });

        // Habit logs
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        for (let i = 13; i >= 0; i--) {
          const d = new Date(today);
          d.setDate(d.getDate() - i);
          const r = Math.random();
          if (medHabit && r > 0.2)
            await db.habitLog
              .create({ data: { itemId: medHabit.id, date: d, value: 10 } })
              .catch(() => {});
          if (runHabit && r > 0.45)
            await db.habitLog
              .create({ data: { itemId: runHabit.id, date: d, value: 5 } })
              .catch(() => {});
          if (readHabit && r > 0.3)
            await db.habitLog
              .create({ data: { itemId: readHabit.id, date: d, value: 20 } })
              .catch(() => {});
          if (waterHabit && r > 0.15)
            await db.habitLog
              .create({ data: { itemId: waterHabit.id, date: d, value: 2 } })
              .catch(() => {});
          if (writeHabit && r > 0.5)
            await db.habitLog
              .create({ data: { itemId: writeHabit.id, date: d, value: 1 } })
              .catch(() => {});
        }

        // Journals
        await item({
          type: "journal",
          title: "Stress about money",
          domainId: domainMap.life,
          projectId: pmap["Get out of Debt"],
          status: "active",
          scheduledAt: daysFromNow(-2, 21),
          content: "Feeling the weight of debt again today. Need to sit down and make a real plan.",
        });
        await item({
          type: "journal",
          title: "Great workout session",
          domainId: domainMap.life,
          projectId: pmap["Health Transformation"],
          status: "active",
          scheduledAt: daysFromNow(-1, 8),
          content: "Hit a new PR on squats today. Energy is finally coming back.",
        });

        // Notes
        await item({
          type: "note",
          title: "Tokyo neighborhood research",
          domainId: domainMap.life,
          projectId: pmap["Japan Trip 2025"],
          status: "active",
          content:
            "## Areas to stay\n- **Shinjuku** — lively, great transit\n- **Shibuya** — young, energetic\n- **Asakusa** — quieter, traditional",
        });
        await item({
          type: "note",
          title: "Startup pricing ideas",
          domainId: domainMap.work,
          projectId: pmap["Launch Startup"],
          status: "active",
          content: "Freemium → $9/mo → $29/mo → custom. Annual gets 2 months free.",
        });

        // Finance
        await item({
          type: "finance",
          title: "Salary",
          domainId: domainMap.finance,
          status: "active",
          dueDate: daysFromNow(5),
          metadata: { kind: "income", amount: 4200, recurring: "monthly" },
        });
        await item({
          type: "finance",
          title: "Rent",
          domainId: domainMap.finance,
          status: "active",
          dueDate: daysFromNow(2),
          metadata: { kind: "expense", amount: 1450, recurring: "monthly" },
        });
        await item({
          type: "finance",
          title: "Netflix",
          domainId: domainMap.finance,
          status: "active",
          dueDate: daysFromNow(8),
          metadata: { kind: "expense", amount: 15.99, recurring: "monthly", subscription: true },
        });
        await item({
          type: "finance",
          title: "Spotify",
          domainId: domainMap.finance,
          status: "active",
          dueDate: daysFromNow(12),
          metadata: { kind: "expense", amount: 11.99, recurring: "monthly", subscription: true },
        });
        await item({
          type: "finance",
          title: "Emergency fund goal",
          domainId: domainMap.finance,
          status: "active",
          metadata: { kind: "goal", amount: 10000, current: 3200 },
        });

        // Contacts
        await item({
          type: "contact",
          title: "Sarah Chen",
          domainId: domainMap.life,
          status: "active",
          metadata: {
            relationship: "close friend",
            birthday: "1992-04-18",
            lastContact: daysFromNow(-12).toISOString(),
          },
        });
        await item({
          type: "contact",
          title: "Marcus Rivera",
          domainId: domainMap.life,
          status: "active",
          metadata: { relationship: "mentor", lastContact: daysFromNow(-30).toISOString() },
        });
        await item({
          type: "contact",
          title: "Priya Patel",
          domainId: domainMap.life,
          status: "active",
          metadata: { relationship: "colleague", lastContact: daysFromNow(-3).toISOString() },
        });

        // Books & media
        await item({
          type: "bookmark",
          title: "Atomic Habits",
          domainId: domainMap.growth,
          projectId: pmap["Read 24 Books"],
          status: "active",
          metadata: {
            author: "James Clear",
            medium: "book",
            status: "reading",
            rating: 5,
            currentPage: 180,
            totalPages: 320,
          },
          content: "Tiny changes, remarkable results. Focus on systems over goals.",
        });
        await item({
          type: "bookmark",
          title: "Deep Work",
          domainId: domainMap.growth,
          projectId: pmap["Read 24 Books"],
          status: "done",
          priority: 2,
          completedAt: daysFromNow(-20),
          metadata: { author: "Cal Newport", medium: "book", status: "finished", rating: 5 },
        });
        await item({
          type: "bookmark",
          title: "The Almanack of Naval Ravikant",
          domainId: domainMap.growth,
          status: "active",
          metadata: { author: "Eric Jorgenson", medium: "book", status: "queued" },
        });

        // Movies
        await item({
          type: "bookmark",
          title: "Everything Everywhere All at Once",
          domainId: domainMap.life,
          status: "active",
          metadata: { medium: "movie", status: "queued", author: "Daniels" },
        });
        await item({
          type: "bookmark",
          title: "Dune: Part Two",
          domainId: domainMap.life,
          status: "active",
          metadata: { medium: "movie", status: "queued", author: "Denis Villeneuve" },
        });
        await item({
          type: "bookmark",
          title: "Spirited Away",
          domainId: domainMap.life,
          status: "done",
          metadata: { medium: "movie", status: "finished", rating: 5, author: "Hayao Miyazaki" },
          completedAt: daysFromNow(-8),
        });

        // Life & Mind
        await item({
          type: "vision",
          title: "Live with intention",
          domainId: domainMap.life,
          status: "active",
          content: "I want every day to be a deliberate choice, not a reaction.",
        });
        await item({
          type: "affirmation",
          title: "I am capable of hard things",
          domainId: domainMap.life,
          status: "active",
        });
        await item({
          type: "goal",
          title: "Run a half-marathon",
          domainId: domainMap.life,
          projectId: pmap["Health Transformation"],
          status: "active",
          dueDate: daysFromNow(90),
          metadata: { measure: "21km race" },
        });

        // Ideas
        await item({
          type: "idea",
          title: "App for tracking plant care",
          domainId: domainMap.life,
          status: "inbox",
          content: "Notification + watering schedule with plant ID.",
        });
        await item({
          type: "idea",
          title: "Weekend podcast about local food",
          domainId: domainMap.life,
          status: "inbox",
        });

        // Inbox items
        await item({
          type: "note",
          title: "Look into tax-advantaged accounts",
          domainId: domainMap.finance,
          status: "inbox",
        });
        await item({
          type: "task",
          title: "Reply to landlord about lease renewal",
          domainId: domainMap.life,
          status: "inbox",
        });

        // Reviews
        await db.review.create({
          data: {
            type: "daily",
            date: daysFromNow(-1, 21),
            status: "completed",
            wins: "Shipped the landing page hero section.",
            challenges: "Got distracted by notifications.",
            learnings: "Deep work blocks need to be phone-free.",
            gratitude: "Grateful for my supportive partner.",
            mood: 4,
            energy: 3,
          },
        });
        await db.review.create({
          data: {
            type: "weekly",
            date: daysFromNow(-4, 20),
            status: "completed",
            weekStart: daysFromNow(-10),
            weekEnd: daysFromNow(-4),
            wins: "Hit 5/7 meditation days, read 80 pages.",
            challenges: "Overspent on takeout.",
            learnings: "Meal prep on Sunday makes the week smoother.",
            gratitude: "Grateful for Marcus's mentorship.",
            priorities: '["Launch landing page","Plan Japan itinerary","3 strength workouts"]',
            mood: 4,
            energy: 3,
          },
        });

        // Links
        const debtJournal = await db.item.findFirst({ where: { title: "Stress about money" } });
        const financialVision = await db.item.findFirst({
          where: { title: "Live with intention" },
        });
        if (debtJournal && financialVision) {
          await db.link
            .create({ data: { fromId: debtJournal.id, toId: financialVision.id, type: "related" } })
            .catch(() => {});
        }
        if (medHabit && writeHabit) {
          await db.link
            .create({ data: { fromId: medHabit.id, toId: writeHabit.id, type: "related" } })
            .catch(() => {});
        }

        return ok({ success: true, message: "Seed data created successfully" });
      },
    },
  },
});
