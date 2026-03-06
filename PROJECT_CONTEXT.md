# PROJECT_CONTEXT — treinos-api

REST API for workout plan management, built with **Fastify**, **TypeScript**, **Prisma**, and **better-auth**.

---

## Architecture

The project follows a **layered architecture** with clear separation of concerns:

```
HTTP Request
    │
    ▼
┌──────────┐     ┌──────────┐     ┌─────────┐     ┌────────────┐
│  Routes   │ ──▶ │ UseCases │ ──▶ │ Prisma  │ ──▶ │ PostgreSQL │
│ (Fastify) │     │ (Logic)  │     │ (ORM)   │     │   (Docker) │
└──────────┘     └──────────┘     └─────────┘     └────────────┘
    │
    ├── Zod schema validation (request/response)
    └── better-auth session check
```

- **Routes** handle HTTP concerns: authentication, validation, and response formatting
- **UseCases** encapsulate business logic and orchestrate database operations via Prisma transactions
- **Schemas** (Zod) define and validate request bodies and response shapes, integrated with Fastify via `fastify-type-provider-zod`
- **Auth** is handled by `better-auth` with a Prisma adapter — routes verify sessions using `auth.api.getSession()`

---

## Folder Structure

```
treinos-api/
├── prisma/
│   └── schema.prisma              # Database schema: models, enums, relations
├── prisma.config.ts               # Prisma datasource config (reads DATABASE_URL)
├── src/
│   ├── index.ts                   # App entrypoint: Fastify setup, plugins, route registration
│   ├── lib/
│   │   ├── auth.ts                # better-auth instance (email/password, Prisma adapter, OpenAPI plugin)
│   │   └── db.ts                  # PrismaClient singleton (uses @prisma/adapter-pg driver)
│   ├── routes/
│   │   └── workoutPlan.ts         # POST /workout-plans — authenticated route
│   ├── useCases/
│   │   └── CreateWorkoutPlan.ts   # Creates a workout plan with days & exercises in a transaction
│   ├── schemas/
│   │   └── index.ts               # Zod schemas: WorkoutPlanSchema, ErrorSchema
│   ├── errors/
│   │   └── index.ts               # Custom errors: NotFoundError
│   └── generated/                 # Auto-generated Prisma client (do not edit)
├── docker-compose.yml             # PostgreSQL 16 container (port 5433)
├── package.json                   # Scripts, deps, engine constraints
├── tsconfig.json                  # TypeScript config (ESM, nodenext)
├── eslint.config.js               # ESLint 9 flat config + Prettier + import sorting
├── .npmrc                         # engine-strict=true (enforces Node 24)
└── .env                           # DATABASE_URL, BETTER_AUTH_SECRET, PORT
```

---

## Technologies

| Category        | Technology                          | Purpose                                     |
| --------------- | ----------------------------------- | ------------------------------------------- |
| Runtime         | Node.js 24                          | JavaScript runtime (enforced via `.npmrc`)  |
| Language        | TypeScript 5.9                      | Type safety, ESM modules (`nodenext`)       |
| Framework       | Fastify 5                           | HTTP server with plugin ecosystem           |
| Validation      | Zod 4 + `fastify-type-provider-zod` | Schema-based request/response validation    |
| ORM             | Prisma 7 + `@prisma/adapter-pg`     | Database access with PostgreSQL driver      |
| Auth            | better-auth                         | Email/password auth with session management |
| Database        | PostgreSQL 16                       | Primary data store (Docker)                 |
| API Docs        | Swagger + Scalar                    | Auto-generated docs at `/docs`              |
| Package Manager | pnpm 10                             | Dependency management                       |
| Linting         | ESLint 9 + Prettier                 | Code quality and formatting                 |

---

## Main Flows

### 1. App Startup (`src/index.ts`)

1. Loads environment variables (`dotenv/config`)
2. Creates a Fastify instance with logging enabled
3. Registers plugins: **Swagger**, **CORS**, **Scalar API Reference**
4. Sets Zod as the validator/serializer compiler
5. Registers route modules (e.g. `/workout-plans`)
6. Mounts a catch-all `/api/auth/*` handler that proxies requests to better-auth
7. Starts listening on `PORT` (default `3000`)

### 2. Authentication (`/api/auth/*`)

1. Client sends request to `/api/auth/sign-up` or `/api/auth/sign-in`
2. Fastify catch-all handler converts the Fastify request to a Fetch API `Request`
3. Passes it to `auth.handler(req)` (better-auth)
4. better-auth manages user creation, credential verification, and session tokens via Prisma
5. Response (with session cookies) is forwarded back to the client

### 3. Create Workout Plan (`POST /workout-plans`)

1. Fastify validates the request body against `WorkoutPlanSchema` (Zod)
2. Route handler calls `auth.api.getSession()` to verify authentication → returns `401` if invalid
3. Instantiates `CreateWorkoutPlan` use case and calls `execute()`
4. Inside a **Prisma transaction**:
   - Deactivates any existing active workout plan (`isActive → false`)
   - Creates the new plan with nested workout days and exercises
   - Fetches the full plan with all relations
5. Returns the complete workout plan or a `404`/`500` error

### 4. Database Access (`src/lib/db.ts`)

1. Reads `DATABASE_URL` from environment
2. Creates a `PrismaPg` adapter (uses the native `pg` driver instead of Prisma's query engine)
3. Instantiates `PrismaClient` with the adapter
4. Caches the client on `globalThis` in non-production to survive hot reloads

---

## Data Model Overview

```
User ─┬─▶ WorkoutPlan ──▶ WorkoutDay ─┬─▶ WorkoutExercise
      │                                └─▶ WorkoutSession
      ├─▶ Session   (better-auth)
      └─▶ Account   (better-auth)

Verification (better-auth, standalone)
```

- **User**: Core user entity (id, email, name)
- **WorkoutPlan**: Named plan with `isActive` flag (only one active at a time per user)
- **WorkoutDay**: Day in a plan, tied to a `WeekDay` enum (MON–SUN), can be a rest day
- **WorkoutExercise**: Exercise details (order, sets, reps, rest time)
- **WorkoutSession**: Tracks when a workout day was performed (start/complete timestamps)
