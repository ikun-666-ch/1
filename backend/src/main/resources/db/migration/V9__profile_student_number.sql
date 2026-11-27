ALTER TABLE users
    ADD COLUMN student_number CHAR(14) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN courier_full_name VARCHAR(50) NULL,
    ADD CONSTRAINT profile_student_ascii14 CHECK (
        student_number IS NULL OR REGEXP_LIKE(student_number,'^[0-9]{14}$','c')
    );

UPDATE users u
  JOIN student_identities i ON i.user_id=u.id
  JOIN courier_applications a ON a.id=i.application_id
SET u.student_number=i.student_id,
    u.courier_full_name=CASE WHEN i.courier_approved THEN a.full_name ELSE NULL END;
