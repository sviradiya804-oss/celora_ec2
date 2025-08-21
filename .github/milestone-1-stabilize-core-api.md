---
name: Fix Bugs in Core API
about: Fix bugs and stabilize dynamic CRUD operations
labels: bug, enhancement, backend
assignees: 
estimated-time: 4h

---

### 🎯 Goal:
Fix known bugs in the dynamic controller and schema definitions.

### 📌 Description:
There are critical bugs affecting data integrity:
- Incorrect update logic using `.save()`
- Duplicate `contactus` schema definition
- Date fields incorrectly stored as strings

###  Acceptance Criteria:
- Update modifies existing documents
- Only one `contactus` schema remains
- All date fields use `type: Date`

### 🧩 Subtasks:
- [ ] Replace `.save()` with `.findOneAndUpdate()` in `commonController.update`
- [ ] Remove duplicate `contactus` schema
- [ ] Change all date fields to `Date`
- [ ] Add indexes to frequently queried fields