# Epic React v1 completion certificates

Let support send a v1 finisher a link to download a certificate. Verify the learner's stored progress before issuing the file. Don't change the current-course or workshop certificate paths.

## Evidence in this repo

- [`/learn`](../apps/epic-react/src/pages/learn.tsx) looks up the legacy modules attached to Epic React Pro v1. The [legacy completion page](../apps/epic-react/src/pages/modules/%5Bmodule%5D/completed.tsx) lists eight core module slugs and an orientation module.
- The [v1 lesson catalog](../apps/epic-react/src/data/epic-react-lesson-titles.csv) records original lesson IDs and lesson types. It includes orientation, optional material, and interviews. It is catalog evidence, not an eligibility policy.
- [`getModuleProgress`](../packages/skill-lesson/lib/module-progress.ts) matches exact current lesson IDs. Imported progress can use the original `lesson-{id}` instead. Replacements need explicit aliases; matching on title or stripping an arbitrary suffix is not enough to prove completion.
- The [current full-course endpoint](../apps/epic-react/src/pages/api/course-certificate.ts) checks the signed-in user's progress and generates a PNG. Its eligibility check targets the current workshops, not the v1 modules.

## Proposed first slice

1. Pin a reviewed v1 manifest: one canonical key per lesson in the eight core modules, with the original ID and verified replacement IDs. Keep the source and revision for each alias. Reject an empty, ambiguous, or incomplete manifest rather than issuing on a partial match.
2. Add a separate authenticated download route, `/api/v1-course-certificate`. Support sends the link; the learner signs in and requests their own file. Use the session's user ID and saved name. Require a valid Epic React Pro v1 purchase and query only that learner's progress for the manifest IDs. Count an alias once, require completion for every lesson on the manifest, and use the latest of those completion dates. Resolve duplicated or reset progress in the tests before issuing from it.
3. Reuse the private course PNG renderer, mark the file **Epic React Pro (v1)**, and label the date **Completed on**. Return `Cache-Control: private, no-store` on every path. Don't upload or persist the image, accept a name or target user in the request, backfill progress, or change the current certificate routes.

## Before implementation

**Assumption to confirm with the Epic React team:** no v1 graduation rule is recorded. Use every lesson in the eight core modules and a valid Epic React Pro v1 purchase. Don't require orientation or separate bonus modules, and don't accept other product tiers. Confirm this rule and how it applies to redeemed team seats before writing issuance code.

Start from the Pro v1 SKU used by `/learn`. Cross-check the lesson set and aliases against the archived curriculum and current v1 module documents. Missing evidence means no issuance for that case.

## Acceptance checks

- A synthetic v1 Pro learner with complete stored progress gets a private, v1-labelled PNG with the recorded completion date, even if their progress spans original and replacement IDs.
- One missing or reset required lesson, an ambiguous alias, or newer-course-only progress cannot issue a v1 certificate. Duplicate rows cannot inflate completion or substitute for a missing lesson.
- An anonymous caller, nonqualifying purchase, or request with another learner's ID cannot get that learner's file. Existing current-course and workshop routes keep their behavior.
- On an approved deploy, support verifies a qualifying and an incomplete synthetic account. Confirm the response is private and inspect the generated PNG. No production data is needed to build or run the tests.
