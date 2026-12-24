import React, { useEffect } from 'react';
import UserDialog from './UserDialog';
import UsersPanel from './UsersPanel';
import ask from './shared/ask';
import { useKept } from './shared/useKept';

// Users tab: the list plus its invite / edit / reset-password dialog.
function UsersTab({ user, showSnackbar, isMobile }) {
    // User management state
    const [users, setUsers] = useKept('users.users', []);
    const [usersLoading, setUsersLoading] = useKept('users.usersLoading', false);
    const [selectedUser, setSelectedUser] = useKept('users.selectedUser', null);
    const [userDialogOpen, setUserDialogOpen] = useKept('users.userDialogOpen', false);
    const [userDialogMode, setUserDialogMode] = useKept('users.userDialogMode', 'create'); // 'create', 'edit', 'resetPassword', 'invite'
    const [newUserData, setNewUserData] = useKept('users.newUserData', { username: '', email: '', password: '', role: 'user' });

    const fetchUsers = () => {
        if (user?.role !== 'admin') return;
        setUsersLoading(true);
        fetch('/api/users')
            .then(response => {
                if (!response.ok) throw new Error('Failed to fetch users');
                return response.json();
            })
            .then(data => {
                setUsers(data);
                setUsersLoading(false);
            })
            .catch(error => {
                console.error('Fetch users error:', error);
                setUsersLoading(false);
            });
    };

    useEffect(() => {
        fetchUsers();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.role]);

    const handleOpenUserDialog = (mode, userData = null) => {
        setUserDialogMode(mode);
        if (mode === 'create') {
            setNewUserData({ username: '', email: '', password: '', role: 'user' });
        } else if (mode === 'edit' && userData) {
            setSelectedUser(userData);
            setNewUserData({ username: userData.username, email: userData.email, role: userData.role, password: '' });
        } else if (mode === 'resetPassword' && userData) {
            setSelectedUser(userData);
            setNewUserData({ ...newUserData, password: '' });
        }
        setUserDialogOpen(true);
    };

    const handleCloseUserDialog = () => {
        setUserDialogOpen(false);
        setSelectedUser(null);
        setNewUserData({ username: '', email: '', password: '', role: 'user' });
    };

    const handleCreateUser = () => {
        fetch('/api/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newUserData),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('User created successfully', 'success');
            handleCloseUserDialog();
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleUpdateUser = () => {
        const updates = { email: newUserData.email, role: newUserData.role };
        fetch(`/api/users/${selectedUser.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updates),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('User updated successfully', 'success');
            handleCloseUserDialog();
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleInviteUser = () => {
        fetch('/api/users/invite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email: newUserData.email, role: newUserData.role }),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then((data) => {
            showSnackbar(data.message || 'User invited successfully', 'success');
            handleCloseUserDialog();
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleToggleUserStatus = (userId, disabled) => {
        fetch(`/api/users/${userId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ disabled }),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar(`User ${disabled ? 'disabled' : 'enabled'} successfully`, 'success');
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleDeleteUser = async (userId) => {
        const user = users.find((u) => u.id === userId);
        if (!await ask(`Delete the account of ${user?.username || user?.email || 'this user'}?`)) return;
        fetch(`/api/users/${userId}`, { method: 'DELETE' })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('User deleted successfully', 'success');
            fetchUsers();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    const handleResetPassword = () => {
        fetch(`/api/users/${selectedUser.username}/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newPassword: newUserData.password }),
        })
        .then(response => {
            if (!response.ok) return response.json().then(err => { throw new Error(err.error); });
            return response.json();
        })
        .then(() => {
            showSnackbar('Password reset successfully', 'success');
            handleCloseUserDialog();
        })
        .catch(error => showSnackbar(error.message, 'error'));
    };

    return (
        <>
            <UsersPanel
                users={users}
                user={user}
                usersLoading={usersLoading}
                isAdmin={user?.role === 'admin'}
                isMobile={isMobile}
                onInvite={() => {
                    setUserDialogMode('invite');
                    setNewUserData({ username: '', email: '', password: '', role: 'user' });
                    setUserDialogOpen(true);
                }}
                onEdit={(u) => handleOpenUserDialog('edit', u)}
                onResetPassword={(u) => handleOpenUserDialog('resetPassword', u)}
                onDelete={(id) => handleDeleteUser(id)}
                onToggleStatus={(id, nextDisabled) => handleToggleUserStatus(id, nextDisabled)}
            />
            <UserDialog
                open={userDialogOpen}
                mode={userDialogMode}
                selectedUser={selectedUser}
                formData={newUserData}
                setFormData={setNewUserData}
                onClose={handleCloseUserDialog}
                onCreate={handleCreateUser}
                onUpdate={handleUpdateUser}
                onInvite={handleInviteUser}
                onResetPassword={handleResetPassword}
            />
        </>
    );
}

export default React.memo(UsersTab);
