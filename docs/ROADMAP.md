# Roadmap

This is where the app is heading: from a personal family-tree editor to a social genealogy platform built around **tree comparison**. The document is a living plan, not a commitment. Phases are ordered by what depends on what. Within a phase, items can move around.

## Vision

Every way of finding a connection between families ends in the same place: **comparing two trees**. The comparison and merge screen that exists today is the centre of the app. Everything else is a way to reach it, or a way to tell you it's worth opening:

```
  Search (a small "search tree")  ─┐
  Suggestions (found for you)      ├──►  Compare with my tree  ──►  review matches
  Notifications                    │                                     │
  Browsing a public tree / profile ┘                                     ▼
                                          copy into my tree  /  link trees  /  "That's me"
                                          /  message the owner
```

## Navigation (target)

The top bar: **My trees · Discover · Matches · 🔔 Notifications · avatar menu (profile, settings, log out)**

| Screen | Purpose |
|---|---|
| My trees | Your trees and trees shared with you (today's `/trees`) |
| Discover | Build a search tree and see trees that match it, or browse surname pages |
| Tree view | The canvas, with editing controls that depend on your access level |
| Person details | Full page for one person: facts, places, residences, photos, notes, sources, history, linked identity, "That's me", claim for someone else, invite |
| Matches | Ranked suggestions: review, dismiss, or never suggest this tree again |
| Notifications | Short alerts that link to the screens above |
| Profile | A user's public page: name, own details (as they choose to share), public trees, connections |
| Settings | Account, privacy defaults, notification preferences |

---

## Phase 1: Accounts and the user's own details

**Goal:** users are real people in the app, not email addresses.

- **Display name**: first name and last name on the account. Ask for both at registration; existing users fill them in on next sign-in. Never show email addresses to other users.
- **My details**: users save information about themselves using **the same fields as a person in a tree** (Phase 2): birth date and place, birth surname, where they live now, where they used to live, photo. One shared data shape makes "That's me" (Phase 5) a direct field-by-field comparison. It also lets the user's details stand in for a tree person once they're linked through an identity.
- **Per-field visibility** for the user's own details: private, connections only, or public.
- Settings page and a basic profile page.

## Phase 2: Richer person data and the person details page

**Goal:** enough detail per person to make matching accurate and trees worth browsing.

- **Dates with precision.** Genealogy dates are often incomplete, so store a date as year with an optional month and day, plus a qualifier: *exact, about, before, after, between*. This replaces today's `BirthYear` / `DeathYear`, and a migration converts the existing values.
- **Places** for birth and death. Start with free text split into parts (town, region, country). Later, add an optional link to a place list or map coordinates for maps and better matching.
- **Residences**: a list of *place + from/to dates* for every person, so you can record where they used to live and where they live now. This is the same structure as the user's own details.
- **Partnerships** (marriages and other unions) with date and place. The app currently only knows parent→child links, and GEDCOM (Phase 3) is built around couples ("families"), so this is required.
- **Notes** (free text) and **sources** (citations such as a parish record or certificate, with an optional link or attachment) attached to a person or to a specific fact.
- **Photos**: upload and attach to people. Needs file storage: a local folder in development, and an S3-compatible store in production (MinIO works in Docker Compose).
- **Person details page** at `/people/:id`: all of the above, plus parents, partners and children as links. The tree canvas keeps the short form and links to the full page.
- **Better matching** in comparison using places, date ranges and residences. Add a **score** to each candidate instead of a plain yes or no.
- **Start recording change history** (see Phase 8). Recording history early is cheap. Rebuilding it later is impossible.

## Phase 3: GEDCOM import and export

**Goal:** users can bring in existing research in one step. This also gives search and suggestions enough data to be useful.

- **Import** a `.ged` file into a new tree. Support GEDCOM 5.5.1 first, because most existing software exports it, and 7.0 after that. Show an import summary: people, families, and anything that was skipped or couldn't be read.
- **Export** any tree you can view in full as `.ged`.
- Keep the IDs from the imported file on each person. This makes re-importing a newer version of the same file possible later.
- Depends on Phase 2: dates with qualifiers, places, partnerships, notes and sources all map directly to GEDCOM records.

## Phase 4: Visibility and viewing other people's trees

**Goal:** other users can see trees safely.

- **Visibility levels** replace the current private/public switch:
  - **Private**: only you and the people you shared it with.
  - **Connections**: your friends and family (Phase 9). Until Phase 9, this behaves like private.
  - **Discoverable**: shows up in search and suggestions with limited details. You have to request access to see the full tree.
  - **Public**: anyone can view.
- **Hide living people** from everyone without access. Treat someone as living if they have no death date and were born less than about 100 years ago. Show them as "Living person" with no details. This matters for GDPR.
- **Read-only tree view** for other users' trees, with the owner's name and a **Compare with my tree** button.
- **Comparison across owners**: the comparison service currently requires you to own both trees. Allow tree B to be any tree you're allowed to view.
- **Copy with credit**: when merging someone else's people into your tree, record the source tree, source person and original owner on each copied person, and show that credit.

## Phase 5: Identities, "That's me" and claims

**Goal:** record that people in different trees are the same real human, and link users to the people in trees who are them.

### Data model: tree persons and identities

- **Tree person**: the `Person` in a tree, with the rich details from Phase 2. It holds **this tree owner's research**. Each tree keeps its own facts, sources and notes.
- **Identity**: a shared record that says "these tree persons are the same human". It links **many tree persons**, at most one per tree, and can belong to **one user**.
  - **Identity with a user**: the user's own details (Phase 1) are the single source of truth. Every linked tree person can show them, within the user's visibility settings, and only the user edits them.
  - **Identity without a user** (for example, ancestors): only links tree persons together. Facts stay in each tree. Where trees disagree, the app shows it ("2 other trees say born 1891") and offers to copy the value in, the same way updates to copied people are reviewed (Phase 10).
- **Why facts don't move into a shared record:**
  - Two owners editing one record would overwrite each other.
  - Researchers legitimately disagree, and each keeps their own evidence.
  - Private notes and sources would leak into other people's trees.
  - A wrong link would mix data everywhere instead of just being unlinked.
- **Identities are created on demand**, when a link is confirmed or an invite is sent, not for every imported person.
- Identities feed the rest of the app:
  - **Confirmed matches** for comparison and suggestions.
  - **Cross-tree links** for linked trees (Phase 10).
  - **Following relatives across trees** for the relationship calculator and the map with timeline.

### Claims

- A **claim** says "this tree person is user X". Two kinds:
  - **"That's me"**: you claim a person in your own tree or someone else's.
  - **Claim for someone else**: you say another user is this person, for example when one relative builds the tree for the whole family.
- **Approval:**
  - The **tree owner** approves, unless the owner made the claim. The owner sees a side-by-side review of the tree person's details and the user's own details, with differences highlighted.
  - The **identified user** must always confirm a claim made by someone else. Being linked exposes their details and family, so it never happens without them.
  - Once both have approved, the tree person joins the user's identity, and the user is notified of later changes to that person.
- **Privacy setting: "Who can identify me in trees"**: *only me / friends and family / anybody*. Default: *friends and family*. This limits spam and unwanted contact. It does not replace confirmation. Friends and family only exist from Phase 9, so until then the options are *only me* and *anybody*.
- **"Not me"** declines a claim and stops future claims about you on that tree person. Later: blocking users.
- **Rules:**
  - A user can be linked to people in many trees, but to only one person per tree.
  - A linked living user **controls what others see about them** in other people's trees, for example by hiding their details even though they don't own the tree. This is the right thing to do and probably required under GDPR.

### Invites

- From a person page, **invite** a relative by email. This creates an identity holding the details the inviter entered.
- The invited person signs up and **accepts the identity and its details as their own**. From then on they own and edit those details.
- A claim for someone who isn't a user yet becomes an invite.

## Phase 6: Search with search trees

**Goal:** find trees that contain a person, or a group of related people.

- In **Discover**, the user builds a small **search tree** with the normal canvas, for example a couple and their children. It is compared against every tree they can see.
- A search tree is a normal tree marked as `Search`. It is private and never appears in search results itself. You can save it as a **saved search** and turn it into a real tree later.
- Results list the matching trees with a score and the people that matched. **Review** opens the normal comparison screen.

**Performance.** Comparing against every tree would be expensive. Searching is cheap if it narrows the candidates first:
1. Keep a **name index**: a table of first name, surname and birth surname for every person in every searchable tree. Store names in a normalised form (lowercase, Polish characters folded: Wójcik → wojcik). Update it when people change.
2. A search first queries this index to find trees that contain **at least one** of the searched names. That's a fast indexed query that returns a handful of trees, not thousands.
3. The full comparison then runs only on those trees, and the search tree is small. Limit search trees to about 30 people.
4. Cache results per search tree until either side changes.

Later: fuzzy name matching (spelling variants, PostgreSQL `pg_trgm`), and year ranges when filtering candidates.

## Phase 7: Suggestions and notifications

**Goal:** the app finds likely connections on its own and tells you.

- **Suggestions** reuse the search pipeline. Each of your trees, and each saved search, is treated as a search tree.
  - A background job (a .NET `BackgroundService` at first, Hangfire if it gets bigger) runs a few minutes after a tree changes, and also nightly.
  - It scores pairs of trees: matched people, plus a bonus when their parents or children also match, plus a bonus when dates and places agree.
  - Pairs above a threshold appear on the **Matches** page. Dismissed pairs are remembered and not suggested again unless the score changes a lot.
- **Notifications** table: user, type, data, created, read. The 🔔 icon shows an unread count. Notification types:
  - new strong match for one of your trees or saved searches
  - someone compared their tree with yours or copied people from it
  - "That's me" claim received, accepted or rejected
  - someone linked you to a person in their tree, or changed a person linked to you
  - sharing invites and access requests (Phases 8–9)
- Delivery: the app checks for new notifications every minute or so at first, then switches to live updates with SignalR. Optional email digest. Users choose each type in Settings.

## Phase 8: Change history and credit

**Goal:** a safe base for shared editing.

- **Change log**: every change to a tree (people, connections, facts, photos) is stored as an entry with the tree, the user, the time, what changed, and the values before and after.
- **History view** per tree and per person: who changed what and when, with **revert** for single changes and **restore the tree as it was on a date**.
- **Credit**: "added by" and "last edited by" on each person, derived from the log. Credit from copied trees (Phase 4) also shows here.
- Later, if needed: **branch maintainers**, a user responsible for one part of a shared tree whose approval is needed for changes there.
- The current undo/redo on the canvas stays as a session-level convenience on top of the log.

## Phase 9: Sharing, access levels and connections between users

**Goal:** families build trees together.

- **Per-tree roles**:
  - **Owner**: everything, including deleting the tree and managing access.
  - **Editor**: edits directly, and changes go into history.
  - **Contributor**: proposes changes, which the owner or editors approve. Good for distant relatives.
  - **Viewer**: read only, including living people.
- Share by inviting a user, or with a link that has an expiry and a role. Users can request access to a discoverable tree.
- **Connections between users**: stranger (default), **friend** or **family**. Invitations go both ways and either side can remove the connection. The "Connections" visibility level and the per-field visibility settings for your own details use these.
- **Family groups**: a named group, such as "The Kowalskis", that people are invited to. It has a **main family tree** that members get editor access to by default, plus a member list. A user can belong to more than one family group.

## Phase 10: Linked trees (staying in sync)

**Goal:** combine trees without making copies that go out of date.

Merging and staying in sync are **different features**:

| | Copy (merge, today) | Linked trees (new) |
|---|---|---|
| What happens | People are copied into a new or existing tree | Nothing is copied. Matched people join a shared **identity** (Phase 5): "their person Y is my person X" |
| After the original changes | Your copy is out of date | You always see the latest version, because it's read from the original |
| Who edits | You edit your copy freely | Each owner edits only their own tree |
| Conflicts | None (separate copies) | None (no shared data) |

Keeping a **copy** in sync automatically isn't a good idea. Both copies get edited, so the app would have to decide whose change wins, and there's no safe automatic answer. Instead:

- **Linked trees** give live syncing. After a comparison, choose **Link** instead of **Copy**: accepted matches become identities (Phase 5), so no separate link table is needed. A **combined view** shows your tree with the linked branches from other trees, styled differently and read-only. This works best with Phase 8 history and Phase 9 access, which decide what you're allowed to see.
- **Copies can still offer updates.** Copied people remember their source (Phase 4), so the app can say: "The source tree changed 3 of the people you copied. Review updates." You accept or ignore each change, the same way you review matches. You choose what to take, so there's no conflict.

---

## Legal and privacy (GDPR and Polish law)

This section applies to every phase. It's a planning checklist, not legal advice. **Have a Polish data protection lawyer (radca prawny or adwokat) review it before the first public launch.**

### Background

- **GDPR (RODO) applies to the platform.** The household exemption covers a private person keeping their own tree, but not publishing to an open audience (CJEU *Lindqvist*), and never whoever provides the tool (Recital 18). The platform is the **controller** for account data, and very likely for tree content too, because it decides what that data is used for: matching, suggestions, search and public view. Supervisory authority: **UODO**.
- **Living vs. deceased:**
  - GDPR only covers living people.
  - Deceased people are still protected through relatives' personal rights under the Polish Civil Code (art. 23–24, *kult pamięci osoby zmarłej*).
  - Data about the dead often reveals things about living descendants.
  - The ~100-year living-person rule matches Polish civil-status records, which are transferred to the state archives after 100 years (births) and 80 years (marriages, deaths).
- **Living relatives who aren't users** are the main risk. The only realistic legal basis is legitimate interest (art. 6(1)(f)), which needs a written balancing test and strong protections, plus a public privacy policy (art. 14) and a way for anyone to object.
- **Special categories** (art. 9): religion, ethnicity, health and sexual orientation. They come up naturally in genealogy (parish records, causes of death, partnerships) and are strictly protected for living people.
- **Images:** under art. 81 of the Polish copyright act (*Prawo autorskie*), publishing a living person's image needs their permission. Copyright in the photo itself is a separate question.
- **Other rules:**
  - A **regulamin** (terms of service) is required by the *ustawa o świadczeniu usług drogą elektroniczną*.
  - **Digital Services Act** basics apply to hosting user content: a way to report content, explanations when content is removed, a contact point.
  - **Cookies**: auth and language storage are strictly necessary. Analytics would need consent under *Prawo komunikacji elektronicznej*.
  - The **age of digital consent** in Poland is **16**.

### Checklist by phase

**Before anything is visible to other users (before Phase 4 goes live)**
- [ ] Privacy policy (in Polish and English) covering users and people in trees who aren't users.
- [ ] Regulamin, in Polish, including a rule that users may only upload photos and documents they have the rights to, and a licence for the platform to display them.
- [ ] Living people hidden by default (no death date and born < ~100 years ago). Living minors are always hidden.
- [ ] A **"Report content about me"** form that works without an account. Covers removal requests, objections and image complaints, with a defined response process.
- [ ] Data protection impact assessment (DPIA, art. 35). Large-scale matching across users and data about people who aren't users make one very likely required. Check UODO's list.
- [ ] Records of processing (art. 30), and a written legitimate-interest balancing test for people in trees who aren't users.
- [ ] Basic DSA content moderation: reporting, explanations for removals, contact point.

**Phase 1: accounts**
- [ ] Age check at registration (16+).
- [ ] Account deletion with defined effects on the user's trees, identity, identity links in other people's trees, and pending claims.
- [ ] "Download my data" (art. 15 and 20). GEDCOM export (Phase 3) covers tree data.
- [ ] Consent recorded for optional public profile fields.

**Phase 2: richer person data**
- [ ] No structured fields for religion, ethnicity, health or sexual orientation. Never use free-text notes in matching.
- [ ] A warning in notes and sources about recording sensitive details of living people.
- [ ] Photos of living people visible only to the uploader and people they share with, unless the person pictured has agreed. Linked users can hide photos of themselves.

**Phase 3: GEDCOM import**
- [ ] Imported living people get the same default protections. Show how many living people were imported, with a privacy reminder.

**Phases 5–7: identities, search, suggestions**
- [ ] Opt out of matching and suggestions (right to object, art. 21), per user and per tree.
- [ ] Living people who aren't users are never shown in search results or suggestions.
- [ ] Explain clearly what a claim or identity link reveals, and to whom, before a user confirms it.
- [ ] The privacy policy describes automatic matching as profiling.

**Phase 9: sharing**
- [ ] Sharing a tree that contains living people shows what the new viewer or editor will see.

**Before production launch (infrastructure)**
- [x] Replace development secrets: JWT key, database password. Send the auth cookie with `Secure` over HTTPS. (Done for the first deployment: see docs/DEPLOYMENT.md.)
- [ ] Hosting in EU data centres. Data processing agreements with hosting, email and storage providers. Document any transfers outside the EU.
- [ ] Breach response procedure: notify UODO within 72 hours (art. 33).
- [ ] Retention periods for deleted accounts, logs, abandoned search trees and the change history.
- [ ] The change history (Phase 8) must respect deletion: erased personal data can't stay recoverable in the history forever.

---

## Possibilities (no phase yet)

- **Surname pages**: `/surnames/kowalski` shows how many trees research the name, the earliest dates, a map of places and residences, related surnames, and the users researching it (if they've made that public). Built on the name index from Phase 6, with places from Phase 2.
- **Messaging** between users, started from a match, a tree or a profile ("I think we share great-grandparents").
- **Activity feed** for trees and family groups you follow.
- **Map with timeline**:
  - Births, deaths and residences shown on a map for a person, a tree, a family group or a surname.
  - A **year slider** shows where family members lived at that time, for example "Where was everyone in 1930?". Playing the slider shows migrations.
  - Through identities, it can include relatives who only appear in linked or relatives' trees.
  - Needs places with coordinates (Phase 2) and residence dates.
- **Relationship calculator**: "How is this person related to me?", starting from your own identity (Phase 5) and following identities across trees. Results like "second cousin once removed", with the path shown on the canvas. Needs translated relationship names: Polish kinship terms differ a lot from English.
- **Relationship types**: adoptive, step and foster parents. GEDCOM supports these, and they need to be allowed alongside the current two-parent limit.
- **Duplicate detection inside one tree**: the matching algorithm run on a tree against itself.

## Open questions

1. **Living people and consent.** How much can a tree owner record about a living relative who isn't a user, or who is a user but hasn't linked themselves? This needs a written privacy policy and a legitimate-interest assessment before Phase 4 goes public (see Legal and privacy).
2. **Claim disputes.** What happens when two users claim the same tree person, or a linked user disagrees with the owner's data? Options: owner decides, linked user can hide their details, or an appeal.
3. **Wrong identity links.** Who can unlink a tree person from an identity without a user? Probably that tree's owner, at any time. And should the other linked trees be notified?
4. **Photos.** Size limits, storage costs, and who may view photos of living people.
5. **Exact meaning of the "Connections" visibility level.** Does it include friends, family, or both? It could be two separate levels.
6. **Family group main tree ownership.** Does it belong to the user who created the group, or to the group, with members as co-owners?

## Dependencies at a glance

```
Phase 1 (accounts, my details) ─┬─► Phase 5 (identities, claims) ─► relationship calculator, map with timeline
Phase 2 (rich person data) ─────┼─► Phase 3 (GEDCOM)
                                └─► better matching ─► Phase 6 (search) ─► Phase 7 (suggestions, notifications)
Phase 4 (visibility, public view) ─► Phases 5, 6, 7
Phase 8 (history) ─► Phase 9 (sharing, connections, family groups) ─► Phase 10 (linked trees)
Phase 5 (identities) ────────────────────────────────────────────────► Phase 10 (linked trees)
Phase 9 (friends and family) ─► "who can identify me" setting (Phase 5 defaults to "only me" until then)
```
