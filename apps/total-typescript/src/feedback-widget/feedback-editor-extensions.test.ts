import {Editor} from '@tiptap/react'
import {feedbackEditorExtensions} from './feedback-editor-extensions'

it('initializes the feedback editor and captures message text', () => {
  const editor = new Editor({extensions: feedbackEditorExtensions})

  try {
    editor.commands.insertContent('A message for support')
    expect(editor.getHTML()).toBe('<p>A message for support</p>')
  } finally {
    editor.destroy()
  }
})
