import React from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import { create } from 'zustand';
import { isPhone } from './phone';
import useBackClose from './useBackClose';

const useQuestion = create(() => ({ open: false, title: '', text: '', action: '', answer: null }));

// Asks before something is deleted. Phones get a bottom sheet of the app, the
// desktop the browser's own box. Resolves to true or false.
// The first question in the message is the sheet's title, the rest its text.
export default function ask(message, action = 'Delete') {
    if (!isPhone()) return Promise.resolve(window.confirm(message));
    const [, title, text] = message.match(/^([^?]*\?)\s*([\s\S]*)$/) || [null, message, ''];
    return new Promise((resolve) => {
        useQuestion.setState({
            open: true, title, text, action,
            answer: (yes) => { useQuestion.setState({ open: false }); resolve(yes); },
        });
    });
}

// Mounted once, in App.
export function QuestionSheet() {
    const { open, title, text, action, answer } = useQuestion();
    useBackClose(open, () => answer(false));
    return (
        <Dialog open={open} onClose={() => answer(false)} role="alertdialog" aria-label={title}>
            <DialogTitle>{title}</DialogTitle>
            {text && <DialogContent>{text}</DialogContent>}
            <DialogActions>
                <Button variant="outlined" onClick={() => answer(false)}>Cancel</Button>
                <Button variant="contained" color="error" onClick={() => answer(true)}>{action}</Button>
            </DialogActions>
        </Dialog>
    );
}
