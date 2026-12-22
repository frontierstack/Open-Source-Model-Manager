#!/bin/bash

# User Account Management Script
# Provides tools to list, reset passwords, and manage user accounts

set -e

# Require root / sudo for Docker access
if [ "$(id -u)" -ne 0 ]; then
    echo ""
    echo "  This script requires root privileges (for Docker)."
    echo "  Run with:  sudo $0 $*"
    echo ""
    exit 1
fi

# Path inside container (for docker exec commands)
CONTAINER_USERS_FILE="/models/.modelserver/users.json"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Dynamically detect the webapp container name
detect_webapp_container() {
    # Try common container name patterns
    local patterns=("modelserver-webapp-1" "modelserver_webapp_1" "opensourcemodelmanager-webapp-1" "opensourcemodelmanager_webapp_1")

    for pattern in "${patterns[@]}"; do
        if docker ps --format '{{.Names}}' | grep -q "^${pattern}$"; then
            echo "$pattern"
            return 0
        fi
    done

    # Fallback: search for any container with 'webapp' in the name from modelserver/opensourcemodelmanager project
    local container=$(docker ps --format '{{.Names}}' | grep -E "(modelserver|opensourcemodelmanager).*webapp" | head -1)
    if [ -n "$container" ]; then
        echo "$container"
        return 0
    fi

    echo ""
    return 1
}

# Get webapp container name
WEBAPP_CONTAINER=$(detect_webapp_container)

if [ -z "$WEBAPP_CONTAINER" ]; then
    echo -e "${RED}Error: Could not find webapp container. Make sure the server is running.${NC}"
    echo "Run './start.sh' to start the server first."
    exit 1
fi

show_menu() {
    echo ""
    echo "=========================================="
    echo "  User Account Management"
    echo "=========================================="
    echo -e "  ${GREEN}Container: $WEBAPP_CONTAINER${NC}"
    echo ""
    echo "1) List all users"
    echo "2) Reset user password"
    echo "3) Delete a user"
    echo "4) Disable a user"
    echo "5) Enable a user"
    echo "6) Delete ALL users (reset)"
    echo "7) Create admin user"
    echo "8) Exit"
    echo ""
}

# Run a script in the webapp container. What was typed travels as environment
# values, never as script text: a password with a ' or \ broke the script or
# was stored as a different password.
container_node() {
    MU_USER="$USERNAME" MU_PASS="$PASSWORD" MU_EMAIL="$EMAIL" \
        docker exec -e MU_USER -e MU_PASS -e MU_EMAIL "$WEBAPP_CONTAINER" node -e "$1"
}

list_users() {
    echo ""
    echo "Current users:"
    echo "----------------------------------------"

    # Use docker exec to read and parse users.json inside the container
    docker exec "$WEBAPP_CONTAINER" sh -c "
        if [ ! -f '$CONTAINER_USERS_FILE' ]; then
            echo 'No users found.'
            exit 0
        fi
        cat '$CONTAINER_USERS_FILE' | jq -r '.[] | \"\(.username // \"(pending)\") (\(.email)) - Role: \(.role) - Status: \(.status // \"active\")\"' 2>/dev/null || echo 'No users found or invalid JSON'
    "
}

reset_password() {
    echo ""
    read -rp "Enter username: " USERNAME

    if [ -z "$USERNAME" ]; then
        echo -e "${RED}Error: Username cannot be empty${NC}"
        return
    fi

    read -rsp "Enter new password: " PASSWORD
    echo ""
    read -rsp "Confirm new password: " PASSWORD_CONFIRM
    echo ""

    if [ "$PASSWORD" != "$PASSWORD_CONFIRM" ]; then
        echo -e "${RED}Error: Passwords do not match${NC}"
        return
    fi

    if [ ${#PASSWORD} -lt 6 ]; then
        echo -e "${RED}Error: Password must be at least 6 characters${NC}"
        return
    fi

    # Use Node.js to update the password with bcrypt
    container_node "
        const fs = require('fs');
        const bcrypt = require('bcryptjs');
        const path = '/models/.modelserver/users.json';

        try {
            const users = JSON.parse(fs.readFileSync(path, 'utf8'));
            const userIndex = users.findIndex(u => (u.username || '').toLowerCase() === process.env.MU_USER.toLowerCase());

            if (userIndex === -1) {
                console.error('User not found');
                process.exit(1);
            }

            const salt = bcrypt.genSaltSync(10);
            const passwordHash = bcrypt.hashSync(process.env.MU_PASS, salt);

            users[userIndex].passwordHash = passwordHash;
            users[userIndex].updatedAt = new Date().toISOString();

            fs.writeFileSync(path + '.tmp', JSON.stringify(users, null, 2), { mode: 0o600 }); fs.renameSync(path + '.tmp', path);
            console.log('Password reset successfully');
        } catch (error) {
            console.error('Error:', error.message);
            process.exit(1);
        }
    " && RC=0 || RC=$?

    if [ $RC -eq 0 ]; then
        echo -e "${GREEN}✓ Password reset successfully for user: $USERNAME${NC}"
    else
        echo -e "${RED}✗ Failed to reset password${NC}"
    fi
}

delete_user() {
    echo ""
    read -rp "Enter username to delete: " USERNAME

    if [ -z "$USERNAME" ]; then
        echo -e "${RED}Error: Username cannot be empty${NC}"
        return
    fi

    read -rp "Are you sure you want to delete user '$USERNAME'? (yes/no): " CONFIRM

    if [ "$CONFIRM" != "yes" ]; then
        echo "Cancelled."
        return
    fi

    container_node "
        const fs = require('fs');
        const path = '/models/.modelserver/users.json';

        try {
            const users = JSON.parse(fs.readFileSync(path, 'utf8'));
            const filtered = users.filter(u => (u.username || '').toLowerCase() !== process.env.MU_USER.toLowerCase());

            if (filtered.length === users.length) {
                console.error('User not found');
                process.exit(1);
            }

            fs.writeFileSync(path + '.tmp', JSON.stringify(filtered, null, 2), { mode: 0o600 }); fs.renameSync(path + '.tmp', path);
            console.log('User deleted successfully');
        } catch (error) {
            console.error('Error:', error.message);
            process.exit(1);
        }
    " && RC=0 || RC=$?

    if [ $RC -eq 0 ]; then
        echo -e "${GREEN}✓ User deleted: $USERNAME${NC}"
    else
        echo -e "${RED}✗ Failed to delete user${NC}"
    fi
}

disable_user() {
    echo ""
    read -rp "Enter username to disable: " USERNAME

    if [ -z "$USERNAME" ]; then
        echo -e "${RED}Error: Username cannot be empty${NC}"
        return
    fi

    container_node "
        const fs = require('fs');
        const path = '/models/.modelserver/users.json';

        try {
            const users = JSON.parse(fs.readFileSync(path, 'utf8'));
            const userIndex = users.findIndex(u => (u.username || '').toLowerCase() === process.env.MU_USER.toLowerCase());

            if (userIndex === -1) {
                console.error('User not found');
                process.exit(1);
            }

            // Check if this is the only admin
            if (users[userIndex].role === 'admin') {
                const activeAdmins = users.filter(u => u.role === 'admin' && u.status !== 'disabled');
                if (activeAdmins.length <= 1) {
                    console.error('Cannot disable the only admin account');
                    process.exit(1);
                }
            }

            users[userIndex].status = 'disabled';
            users[userIndex].updatedAt = new Date().toISOString();

            fs.writeFileSync(path + '.tmp', JSON.stringify(users, null, 2), { mode: 0o600 }); fs.renameSync(path + '.tmp', path);
            console.log('User disabled successfully');
        } catch (error) {
            console.error('Error:', error.message);
            process.exit(1);
        }
    " && RC=0 || RC=$?

    if [ $RC -eq 0 ]; then
        echo -e "${GREEN}✓ User disabled: $USERNAME${NC}"
    else
        echo -e "${RED}✗ Failed to disable user${NC}"
    fi
}

enable_user() {
    echo ""
    read -rp "Enter username to enable: " USERNAME

    if [ -z "$USERNAME" ]; then
        echo -e "${RED}Error: Username cannot be empty${NC}"
        return
    fi

    container_node "
        const fs = require('fs');
        const path = '/models/.modelserver/users.json';

        try {
            const users = JSON.parse(fs.readFileSync(path, 'utf8'));
            const userIndex = users.findIndex(u => (u.username || '').toLowerCase() === process.env.MU_USER.toLowerCase());

            if (userIndex === -1) {
                console.error('User not found');
                process.exit(1);
            }

            users[userIndex].status = 'active';
            users[userIndex].updatedAt = new Date().toISOString();

            fs.writeFileSync(path + '.tmp', JSON.stringify(users, null, 2), { mode: 0o600 }); fs.renameSync(path + '.tmp', path);
            console.log('User enabled successfully');
        } catch (error) {
            console.error('Error:', error.message);
            process.exit(1);
        }
    " && RC=0 || RC=$?

    if [ $RC -eq 0 ]; then
        echo -e "${GREEN}✓ User enabled: $USERNAME${NC}"
    else
        echo -e "${RED}✗ Failed to enable user${NC}"
    fi
}

delete_all_users() {
    echo ""
    echo -e "${RED}WARNING: This will delete ALL user accounts and sessions!${NC}"
    echo "This action cannot be undone."
    echo ""
    read -rp "Type 'DELETE ALL' to confirm: " CONFIRM

    if [ "$CONFIRM" != "DELETE ALL" ]; then
        echo "Cancelled."
        return
    fi

    # Use docker exec to delete users file inside the container
    docker exec "$WEBAPP_CONTAINER" sh -c "
        if [ -f '$CONTAINER_USERS_FILE' ]; then
            rm -f '$CONTAINER_USERS_FILE'
            echo 'All user accounts deleted'
        else
            echo 'No users file found.'
        fi
    " && RC=0 || RC=$?

    if [ $RC -eq 0 ]; then
        echo -e "${GREEN}✓ All user accounts deleted${NC}"
    fi

    # Also clear active sessions
    echo ""
    echo "Clearing active sessions..."
    docker exec "$WEBAPP_CONTAINER" sh -c 'rm -rf /models/.modelserver/sessions/*' 2>/dev/null || true
    echo -e "${GREEN}✓ Sessions cleared${NC}"

    echo ""
    echo "Users will need to register again at https://localhost:3001"
}

create_admin() {
    echo ""
    read -rp "Enter admin username: " USERNAME
    read -rp "Enter admin email: " EMAIL
    read -rsp "Enter admin password: " PASSWORD
    echo ""
    read -rsp "Confirm password: " PASSWORD_CONFIRM
    echo ""

    if [ "$PASSWORD" != "$PASSWORD_CONFIRM" ]; then
        echo -e "${RED}Error: Passwords do not match${NC}"
        return
    fi

    container_node "
        const fs = require('fs');
        const bcrypt = require('bcryptjs');
        const crypto = require('crypto');
        const path = '/models/.modelserver/users.json';

        try {
            let users = [];
            if (fs.existsSync(path)) {
                users = JSON.parse(fs.readFileSync(path, 'utf8'));
            }

            // Check if user exists
            if (users.find(u => (u.username || '').toLowerCase() === process.env.MU_USER.toLowerCase())) {
                console.error('Username already exists');
                process.exit(1);
            }

            if (users.find(u => (u.email || '').toLowerCase() === process.env.MU_EMAIL.toLowerCase())) {
                console.error('Email already exists');
                process.exit(1);
            }

            const salt = bcrypt.genSaltSync(10);
            const passwordHash = bcrypt.hashSync(process.env.MU_PASS, salt);

            const user = {
                id: crypto.randomUUID(),
                username: process.env.MU_USER,
                email: process.env.MU_EMAIL,
                passwordHash: passwordHash,
                role: 'admin',
                status: 'active',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };

            users.push(user);

            // Create directory if needed
            const dir = require('path').dirname(path);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }

            fs.writeFileSync(path + '.tmp', JSON.stringify(users, null, 2), { mode: 0o600 }); fs.renameSync(path + '.tmp', path);
            console.log('Admin user created successfully');
        } catch (error) {
            console.error('Error:', error.message);
            process.exit(1);
        }
    " && RC=0 || RC=$?

    if [ $RC -eq 0 ]; then
        echo -e "${GREEN}✓ Admin user created: $USERNAME${NC}"
    else
        echo -e "${RED}✗ Failed to create admin user${NC}"
    fi
}

# Main loop
while true; do
    show_menu
    read -rp "Select an option (1-8): " CHOICE

    case $CHOICE in
        1) list_users ;;
        2) reset_password ;;
        3) delete_user ;;
        4) disable_user ;;
        5) enable_user ;;
        6) delete_all_users ;;
        7) create_admin ;;
        8) echo "Goodbye!"; exit 0 ;;
        *) echo -e "${RED}Invalid option${NC}" ;;
    esac
done
