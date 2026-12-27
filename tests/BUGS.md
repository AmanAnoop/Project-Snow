# Found a bug? How to report it

For everyone who tests TouseOS, people and agents.

**Is it about safety or privacy?** For example: you can see something you shouldn't, open another chapter's page, or change something without permission. **Don't post it on GitHub.** This repository is public. Tell Aman or Ajay privately, and stop there: don't try it on more people or chapters.

**Anything else:** comment on the issue of the lane that owns the screen (the list is on #201). One comment for each bug:

```
**What happens:** I tap Going and it goes back to Maybe.
**What should happen:** It stays on Going.
**Steps:** 1. Sign in as a member. 2. Open an event that is full. 3. Tap Going.
**Who:** general member (president, treasurer, suspended member, other chapter ...)
**Where:** local fake chapter, integration 1a2b3c4d, 390 px, Chrome, dark
**How often:** every time
**Picture:** (from the fake chapter only)
```

- Use the fake chapter. Never the live site, and never a real person's name, phone, email or photo in a picture or in the steps.
- Look first whether someone reported it already, and add to that one.
- Don't fix it in someone else's files. The owner does that and adds a test that would have caught it.
- A browser test that fails is a report too: link the run and name the test. The run keeps a picture and a recording for 7 days.
