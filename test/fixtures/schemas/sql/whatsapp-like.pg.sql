-- ==============================================================================
-- WhatsApp-Clone PostgreSQL DDL
-- ==============================================================================

-- Enable the pgcrypto extension for UUID generation (if using older Postgres versions)
-- For Postgres 13+, gen_random_uuid() is built-in.
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==============================================================================
-- ENUMS
-- ==============================================================================

CREATE TYPE chat_type AS ENUM ('direct', 'group');
CREATE TYPE participant_role AS ENUM ('member', 'admin');
CREATE TYPE message_type AS ENUM ('text', 'image', 'video', 'audio', 'document', 'system');
CREATE TYPE delivery_status AS ENUM ('sent', 'delivered', 'read');

-- ==============================================================================
-- TABLES
-- ==============================================================================

-- 1. USERS
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_number VARCHAR(20) UNIQUE NOT NULL,
    username VARCHAR(50),
    bio VARCHAR(255),
    profile_picture_url TEXT,
    last_seen TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    is_online BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 2. CONTACTS (User's address book)
CREATE TABLE contacts (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contact_name VARCHAR(100) NOT NULL, -- Name as saved by the user
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, contact_id)
);

-- 3. CHATS (Conversations)
CREATE TABLE chats (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type chat_type NOT NULL DEFAULT 'direct',
    group_name VARCHAR(100), -- Null for direct chats
    group_description VARCHAR(255),
    group_avatar_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 4. CHAT PARTICIPANTS (Mapping users to chats)
CREATE TABLE chat_participants (
    chat_id UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role participant_role NOT NULL DEFAULT 'member',
    joined_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    left_at TIMESTAMP WITH TIME ZONE, -- Null if currently active
    PRIMARY KEY (chat_id, user_id)
);

-- 5. MESSAGES
CREATE TABLE messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type message_type NOT NULL DEFAULT 'text',
    content TEXT, -- Nullable because a message could be just an image
    media_url TEXT,
    reply_to_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE -- Soft delete for "Message deleted" state
);

-- 6. MESSAGE STATUS (Read receipts per user)
CREATE TABLE message_status (
    message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- The recipient
    status delivery_status NOT NULL DEFAULT 'sent',
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (message_id, user_id)
);

-- ==============================================================================
-- INDEXES
-- ==============================================================================
-- Indexes are crucial for a messaging app's read-heavy operations.

-- Quick lookup by phone number
CREATE INDEX idx_users_phone ON users(phone_number);

-- Fetching all chats for a specific user
CREATE INDEX idx_chat_participants_user_id ON chat_participants(user_id);

-- Fetching messages for a specific chat (ordered chronologically)
CREATE INDEX idx_messages_chat_id_created_at ON messages(chat_id, created_at DESC);

-- Fetching unread/undelivered messages
CREATE INDEX idx_message_status_user_status ON message_status(user_id, status);

-- ==============================================================================
-- TRIGGERS (Auto-update updated_at columns)
-- ==============================================================================

CREATE OR REPLACE FUNCTION update_modified_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_users_modtime
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE PROCEDURE update_modified_column();

CREATE TRIGGER update_chats_modtime
    BEFORE UPDATE ON chats
    FOR EACH ROW EXECUTE PROCEDURE update_modified_column();

CREATE TRIGGER update_messages_modtime
    BEFORE UPDATE ON messages
    FOR EACH ROW EXECUTE PROCEDURE update_modified_column();

CREATE TRIGGER update_message_status_modtime
    BEFORE UPDATE ON message_status
    FOR EACH ROW EXECUTE PROCEDURE update_modified_column();

-- Optional: Trigger to update 'chats.updated_at' whenever a new message is inserted 
-- (useful for sorting the chat list by recent activity)
CREATE OR REPLACE FUNCTION update_chat_timestamp_on_message()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE chats SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.chat_id;
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER trg_update_chat_timestamp
    AFTER INSERT ON messages
    FOR EACH ROW EXECUTE PROCEDURE update_chat_timestamp_on_message();
