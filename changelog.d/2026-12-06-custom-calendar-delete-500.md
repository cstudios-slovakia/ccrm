### Fixed
- **Deleting a custom calendar or a calendar event no longer answers an error** (`public/api/custom_calendars.php`): the delete itself worked, but the note that records what was deleted was written with the wrong arguments, so the server failed after the delete and the app was told it had not worked. The record now lists the deleted calendar or event.
