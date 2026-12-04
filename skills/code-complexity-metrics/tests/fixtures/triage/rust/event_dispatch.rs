// triage fixture: event-dispatch (large match, each arm one call; never a problem)
pub enum Event {
    Opened(u32),
    Closed(u32),
    KeyDown(u32),
    KeyUp(u32),
    Click(u32),
    DoubleClick(u32),
    Scroll(u32),
    Resize(u32),
    Focus(u32),
    Blur(u32),
    Hover(u32),
    Leave(u32),
    DragStart(u32),
    DragEnd(u32),
    Drop(u32),
    Paste(u32),
    Copy(u32),
    Cut(u32),
    Undo(u32),
    Redo(u32),
    Save(u32),
    Load(u32),
    Error(u32),
    Tick(u32),
    Timeout(u32),
    Connect(u32),
    Disconnect(u32),
    Message(u32),
    Ack(u32),
    Retry(u32),
    Quit(u32),
}

pub trait Handler {
    fn on_opened(&mut self, arg: u32);
    fn on_closed(&mut self, arg: u32);
    fn on_key_down(&mut self, arg: u32);
    fn on_key_up(&mut self, arg: u32);
    fn on_click(&mut self, arg: u32);
    fn on_double_click(&mut self, arg: u32);
    fn on_scroll(&mut self, arg: u32);
    fn on_resize(&mut self, arg: u32);
    fn on_focus(&mut self, arg: u32);
    fn on_blur(&mut self, arg: u32);
    fn on_hover(&mut self, arg: u32);
    fn on_leave(&mut self, arg: u32);
    fn on_drag_start(&mut self, arg: u32);
    fn on_drag_end(&mut self, arg: u32);
    fn on_drop(&mut self, arg: u32);
    fn on_paste(&mut self, arg: u32);
    fn on_copy(&mut self, arg: u32);
    fn on_cut(&mut self, arg: u32);
    fn on_undo(&mut self, arg: u32);
    fn on_redo(&mut self, arg: u32);
    fn on_save(&mut self, arg: u32);
    fn on_load(&mut self, arg: u32);
    fn on_error(&mut self, arg: u32);
    fn on_tick(&mut self, arg: u32);
    fn on_timeout(&mut self, arg: u32);
    fn on_connect(&mut self, arg: u32);
    fn on_disconnect(&mut self, arg: u32);
    fn on_message(&mut self, arg: u32);
    fn on_ack(&mut self, arg: u32);
    fn on_retry(&mut self, arg: u32);
    fn on_quit(&mut self, arg: u32);
}

pub fn dispatch(h: &mut dyn Handler, event: &Event) {
    match event {
        Event::Opened(a) => h.on_opened(*a),
        Event::Closed(a) => h.on_closed(*a),
        Event::KeyDown(a) => h.on_key_down(*a),
        Event::KeyUp(a) => h.on_key_up(*a),
        Event::Click(a) => h.on_click(*a),
        Event::DoubleClick(a) => h.on_double_click(*a),
        Event::Scroll(a) => h.on_scroll(*a),
        Event::Resize(a) => h.on_resize(*a),
        Event::Focus(a) => h.on_focus(*a),
        Event::Blur(a) => h.on_blur(*a),
        Event::Hover(a) => h.on_hover(*a),
        Event::Leave(a) => h.on_leave(*a),
        Event::DragStart(a) => h.on_drag_start(*a),
        Event::DragEnd(a) => h.on_drag_end(*a),
        Event::Drop(a) => h.on_drop(*a),
        Event::Paste(a) => h.on_paste(*a),
        Event::Copy(a) => h.on_copy(*a),
        Event::Cut(a) => h.on_cut(*a),
        Event::Undo(a) => h.on_undo(*a),
        Event::Redo(a) => h.on_redo(*a),
        Event::Save(a) => h.on_save(*a),
        Event::Load(a) => h.on_load(*a),
        Event::Error(a) => h.on_error(*a),
        Event::Tick(a) => h.on_tick(*a),
        Event::Timeout(a) => h.on_timeout(*a),
        Event::Connect(a) => h.on_connect(*a),
        Event::Disconnect(a) => h.on_disconnect(*a),
        Event::Message(a) => h.on_message(*a),
        Event::Ack(a) => h.on_ack(*a),
        Event::Retry(a) => h.on_retry(*a),
        Event::Quit(a) => h.on_quit(*a),
    }
}
