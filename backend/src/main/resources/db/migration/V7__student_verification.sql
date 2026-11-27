ALTER TABLE courier_applications
    ADD COLUMN purpose ENUM('courier','student') NOT NULL DEFAULT 'courier',
    ADD UNIQUE INDEX application_user_purpose (user_id,purpose);
ALTER TABLE courier_applications DROP INDEX user_id;

ALTER TABLE student_identities ADD COLUMN courier_approved BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE student_identities ALTER COLUMN courier_approved SET DEFAULT FALSE;
