# Roots & Branches – Family Tree App

A web app for building and exploring family trees. Users sign up, create one or more trees, add people and parent–child connections on an interactive canvas, and compare two trees to find and merge the people they have in common.

The project has two parts:

- **`FamilyTreeApp.Api`**: ASP.NET Core (.NET 10) REST API with Entity Framework Core, PostgreSQL and ASP.NET Identity.
- **`familytree-frontend`**: React 19 + TypeScript single-page app built with Vite, using React Flow (`@xyflow/react`) for the tree canvas.

## Features

### Accounts
- Register and sign in with email and password (ASP.NET Identity password rules apply).
- The session is a JWT stored in an HTTP-only cookie (`auth_token`).
- Top bar with an account menu showing who is signed in, plus log out.

### Family trees
- Create, rename and delete trees. Deleting a tree also removes its people and connections.
- Mark each tree as **private** or **public**. For now this is only stored on the tree; other users can't browse public trees yet.
- Every tree belongs to the user who created it. All API calls check ownership.

### People and connections
- Each person has a first name, last name, an optional **birth surname** (for example a maiden name), and optional birth and death years.
- Edit a person's details on the canvas: double-click a field or press Enter.
- Hover over a person and use the **+** buttons to add a parent or a child. New people are placed next to their relatives.
- Draw connections between people, and select connections to remove them.
- Connections are checked on the server:
  - A person can't be their own parent.
  - Both people must be in the same tree.
  - A person can have at most two parents.
  - The same pair can't be connected twice.
  - A person can't become their own ancestor (cycle detection).
- Drag people to arrange the tree. You can reset the layout, switch between curved and straight lines, and select several items to delete them at once.
- **Undo / redo** for adds, edits, deletes, moves and connection changes (Ctrl+Z / Ctrl+Y).

### Tree comparison and merging
- Pick two of your trees and get a list of **match candidates**: people who may be the same person in both trees.
- To be a candidate, two people need the same first name and a shared surname. A person's current surname and birth surname both count, so a woman listed under her married name in one tree can match her maiden name in the other.
- Candidates whose parents clearly don't match are filtered out.
- Accept all matches at once and choose which tree's details win, or accept and reject each match yourself.
- Preview the merged tree. People are colour-coded by the tree they came from, matched people are highlighted, and you can edit the preview before saving.
- **Save the preview as a new tree.** The two original trees are not changed.

### Other
- English and Polish interface, with a language switcher. The app remembers your choice and otherwise follows your browser's language.
- Readable error messages from the API in forms, translated into the selected language.
- Swagger UI for the API in the Development environment.

## Tech stack

| Layer    | Technologies |
|----------|--------------|
| Backend  | .NET 10, ASP.NET Core Web API, EF Core 10, Npgsql, ASP.NET Identity, JWT bearer auth, Swashbuckle |
| Database | PostgreSQL 18 |
| Frontend | React 19, TypeScript, Vite, React Router, React Flow, Axios, i18next |
| Tests    | xUnit, EF Core InMemory provider |
| Tooling  | Docker / Docker Compose |

## Project structure

```
family-tree-app/
├── FamilyTreeApp.Api/          # ASP.NET Core API
│   ├── Controllers/            # Auth, FamilyTrees, Persons, Relationships
│   ├── Data/AppDbContext.cs    # EF Core context
│   ├── DTOs/                   # Request/response models
│   ├── Entities/               # ApplicationUser, FamilyTree, Person, ParentChild
│   ├── Migrations/             # EF Core migrations
│   ├── Services/               # Relationship rules, cycle detection, tree comparison
│   └── Dockerfile
├── FamilyTreeApp.Tests/        # xUnit tests
├── familytree-frontend/        # React + Vite frontend
│   ├── src/api/                # Axios API clients
│   ├── src/pages/              # Login, Register, TreeView, TreeComparison
│   ├── src/locales/            # en.ts, pl.ts
│   └── Dockerfile
├── docker-compose.yml          # db + api + frontend
└── FamilyTree.slnx             # .NET solution
```

## Getting started

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose), **or** the tools below for running without Docker.
- [.NET 10 SDK](https://dotnet.microsoft.com/download)
- EF Core CLI tools, used to apply database migrations:
  ```powershell
  dotnet tool install --global dotnet-ef
  ```
- [Node.js](https://nodejs.org/) 22 or newer (only needed to run the frontend outside Docker)

### 1. Create the frontend environment file

The frontend reads the API address from `familytree-frontend/.env`. This file is git-ignored, so you need to create it:

```
VITE_API_URL=http://localhost:8080/api
```

Use `http://localhost:8080/api` with Docker. If you run the API with `dotnet run`, use `http://localhost:5263/api` instead (see option B).

### Option A: Run everything with Docker Compose (recommended)

1. From the repository root, build and start the database, API and frontend:
   ```powershell
   docker compose up --build
   ```
2. Migrations are not applied on startup. On the first run, and after pulling new migrations, apply them from your machine to the database container:
   ```powershell
   cd FamilyTreeApp.Api
   dotnet ef database update --connection "Host=localhost;Port=5432;Database=familytree;Username=family;Password=family"
   ```
3. Open the app at **http://localhost:5173/login** and create an account. There is no page at `/`, so start at `/login` or `/register`.

| Service    | URL |
|------------|-----|
| Frontend   | http://localhost:5173 |
| API        | http://localhost:8080/api |
| Swagger UI | http://localhost:8080/swagger |
| PostgreSQL | `localhost:5432`, database `familytree`, user/password `family` |

Source folders are mounted into the containers, so frontend changes hot-reload. After API changes, restart the `api` service:

```powershell
docker compose restart api
```

To stop everything:

```powershell
docker compose down
```

Add `-v` to also delete the database volume.

### Option B: Run locally without Docker for the API and frontend

1. Start PostgreSQL. You can use the Compose service on its own:
   ```powershell
   docker compose up -d db
   ```
2. Configure the API with user secrets. The JWT key must be a random string of at least 32 characters:
   ```powershell
   cd FamilyTreeApp.Api
   dotnet user-secrets set "ConnectionStrings:DefaultConnection" "Host=localhost;Port=5432;Database=familytree;Username=family;Password=family"
   dotnet user-secrets set "Jwt:Key" "<a long random secret of at least 32 characters>"
   ```
3. Apply migrations and start the API. It listens on http://localhost:5263, with Swagger at `/swagger`:
   ```powershell
   dotnet ef database update
   dotnet run --launch-profile http
   ```
4. In `familytree-frontend/.env`, set `VITE_API_URL=http://localhost:5263/api`. Then start the frontend:
   ```powershell
   cd familytree-frontend
   npm install
   npm run dev
   ```
5. Open **http://localhost:5173/login**.

> The API's CORS policy only allows `http://localhost:5173`, so serve the frontend from that address.

## Configuration

| Setting | Where | Description |
|---------|-------|-------------|
| `ConnectionStrings:DefaultConnection` | env var / user secrets | PostgreSQL connection string |
| `Jwt:Key` | env var / user secrets | Signing key for auth tokens (at least 32 characters) |
| `Jwt:Issuer`, `Jwt:Audience` | `appsettings.json` | Both `FamilyTreeApp` by default |
| `VITE_API_URL` | `familytree-frontend/.env` | Base URL of the API, including `/api` |

In environment variables, use `__` in place of `:`, for example `ConnectionStrings__DefaultConnection` and `Jwt__Key`. This is how `docker-compose.yml` sets them.

## Running tests

```powershell
dotnet test
```

The tests use the EF Core in-memory provider, so they need no database. They cover:
- the rules for creating connections
- cycle detection
- finding match candidates when comparing trees, including birth-surname matching

Frontend linting and production build:

```powershell
cd familytree-frontend
npm run lint
npm run build
```

## API overview

Every endpoint except register, login and logout requires the auth cookie.

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST   | `/api/auth/register` | Create an account and sign in |
| POST   | `/api/auth/login` | Sign in |
| GET    | `/api/auth/me` | Current user |
| POST   | `/api/auth/logout` | Clear the auth cookie |
| GET    | `/api/familytrees` | List your trees |
| POST   | `/api/familytrees` | Create a tree |
| POST   | `/api/familytrees/merged` | Save a merged tree (people and connections) |
| GET    | `/api/familytrees/{id}` | Get a tree |
| PUT    | `/api/familytrees/{id}` | Rename a tree or change its visibility |
| DELETE | `/api/familytrees/{id}` | Delete a tree with its people and connections |
| GET    | `/api/familytrees/{id}/persons` | People in a tree |
| GET    | `/api/familytrees/{treeAId}/compare/{treeBId}` | Match candidates between two trees |
| POST   | `/api/persons` | Add a person |
| GET / PUT / DELETE | `/api/persons/{id}` | Read, update or delete a person |
| GET    | `/api/persons/{id}/parents` | A person's parents |
| GET    | `/api/persons/{id}/children` | A person's children |
| POST   | `/api/relationships` | Create a parent–child connection |
| GET / DELETE | `/api/relationships/{parentId}/{childId}` | Read or remove a connection |

You can browse and try the full API in Swagger UI.

## Development notes

- **Adding a migration** after changing entities:
  ```powershell
  cd FamilyTreeApp.Api
  dotnet ef migrations add <Name>
  dotnet ef database update
  ```
- **Translations**: UI text lives in `familytree-frontend/src/locales/en.ts` and `pl.ts`. Every key in `en.ts` must also exist in `pl.ts`, and the TypeScript compiler checks this.
- **Local development only**: the database password and JWT key in `docker-compose.yml` are for local development. The auth cookie is sent without the `Secure` flag so it works over plain HTTP. Change both before deploying anywhere public.
