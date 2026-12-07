package server

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/Thrashy190/ink/internal/store"
)

// Areas, tasks, events and boards: the planning side of Ink.

func (h *handlers) plannerRoutes(api *gin.RouterGroup) {
	// A change tells the person's other tabs which of their data to load again (the react-query keys in
	// web/src/stores/planner.ts); a change to a page of the tree, everyone with the vault open
	areas := h.notifyPlanner([]string{"areas"}, []string{"tasks"}, []string{"events"}, []string{"boards"})
	tasks := h.notifyPlanner([]string{"tasks"}, []string{"log"})
	events := h.notifyPlanner([]string{"events"}, []string{"log"})
	boards := h.notifyPlanner([]string{"boards"}, []string{"board"}, []string{"due"})
	board := h.notifyPlanner([]string{"board"}, []string{"due"}, []string{"log"})
	calendars := h.notifyPlanner([]string{"calendars"}, []string{"events"})
	read, write := false, true

	api.GET("/areas", h.areas)
	api.POST("/areas", areas, h.createArea)
	api.PATCH("/areas/:id", validID, areas, h.updateArea)
	api.DELETE("/areas/:id", validID, areas, h.deleteArea)

	api.GET("/tasks", h.tasks)
	api.POST("/tasks", tasks, h.createTask)
	api.PATCH("/tasks/:id", validID, tasks, h.updateTask)
	api.DELETE("/tasks/:id", validID, tasks, h.deleteTask)
	api.PUT("/tasks/:id/done/:day", validID, tasks, h.setTaskDone(true))
	api.DELETE("/tasks/:id/done/:day", validID, tasks, h.setTaskDone(false))

	api.GET("/calendars", h.calendars)
	api.POST("/calendars", calendars, h.createCalendar)
	api.PATCH("/calendars/:id", validID, h.page("calendar", write), calendars, h.updateCalendar)
	api.DELETE("/calendars/:id", validID, h.page("calendar", write), calendars, h.deleteCalendar)

	api.GET("/events", h.events)
	api.POST("/events", events, h.createEvent)
	api.PATCH("/events/:id", validID, h.page("event", write), events, h.updateEvent)
	api.DELETE("/events/:id", validID, h.page("event", write), events, h.deleteEvent)
	// Some days of a routine: ?scope=day|following|all, from :day
	api.PATCH("/events/:id/days/:day", validID, h.page("event", write), events, h.changeRoutine)
	api.DELETE("/events/:id/days/:day", validID, h.page("event", write), events, h.deleteRoutineDays)
	api.PUT("/events/:id/done/:day", validID, h.page("event", write), events, h.setEventDone(true))
	api.DELETE("/events/:id/done/:day", validID, h.page("event", write), events, h.setEventDone(false))

	// What [[links]] in notes name besides notes and pages: cards by their keys, events by their titles and days
	api.GET("/linkables", h.linkables)

	api.GET("/boards", h.boards)
	api.POST("/boards", boards, h.createBoard)
	api.GET("/boards/:id", validID, h.page("board", read), h.board)
	api.PATCH("/boards/:id", validID, h.page("board", write), boards, h.updateBoard)
	api.DELETE("/boards/:id", validID, h.page("board", write), boards, h.deleteBoard)
	api.POST("/boards/:id/columns", validID, h.page("board", write), board, h.createColumn)
	api.POST("/boards/:id/epics", validID, h.page("board", write), board, h.createEpic)
	api.POST("/boards/:id/stories", validID, h.page("board", write), board, h.createStory)
	api.POST("/boards/:id/labels", validID, h.page("board", write), board, h.createLabel)
	api.PATCH("/columns/:id", validID, h.page("column", write), board, h.updateColumn)
	api.DELETE("/columns/:id", validID, h.page("column", write), board, h.deleteColumn)
	api.PATCH("/epics/:id", validID, h.page("epic", write), board, h.updateEpic)
	api.DELETE("/epics/:id", validID, h.page("epic", write), board, h.deleteEpic)
	api.PATCH("/labels/:id", validID, h.page("label", write), board, h.updateLabel)
	api.DELETE("/labels/:id", validID, h.page("label", write), board, h.deleteLabel)
	api.GET("/stories/due", h.dueStories)
	api.GET("/stories/today", h.todayStories)
	api.PATCH("/stories/:id", validID, h.page("story", write), board, h.updateStory)
	api.DELETE("/stories/:id", validID, h.page("story", write), board, h.deleteStory)

	// Checklists: a step is of a task or a story
	steps := h.notifyPlanner([]string{"tasks"}, []string{"board"}, []string{"log"})
	api.POST("/tasks/:id/items", validID, steps, h.addItem("task"))
	api.POST("/stories/:id/items", validID, h.page("story", write), steps, h.addItem("story"))
	api.PATCH("/items/:id", validID, h.page("item", write), steps, h.updateItem)
	api.DELETE("/items/:id", validID, h.page("item", write), steps, h.deleteItem)
	api.PUT("/items/:id/done/:day", validID, h.page("item", write), steps, h.setItemDone(true))
	api.DELETE("/items/:id/done/:day", validID, h.page("item", write), steps, h.setItemDone(false))
	api.GET("/log", h.dayLog)
}

// notifyPlanner runs the handler, then, when it changed something, tells the person's other tabs (plannerChanged).
func (h *handlers) notifyPlanner(keys ...[]string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		if c.Writer.Status() >= 300 {
			return
		}
		if c.GetBool(ctxTreePage) {
			h.hub.ToVault(scopeOf(c).VaultID, connOf(c), map[string]any{"t": "planner", "keys": keys})
			return
		}
		h.plannerChanged(c, keys...)
	}
}

// respond answers with v, or with the status err calls for.
func respond(c *gin.Context, status int, v any, err error) {
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(status, v)
}

func deleted(c *gin.Context, err error) {
	if err != nil {
		fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func toOptional[T any](o optional[*T]) store.Optional[T] {
	return store.Optional[T]{Set: o.Set, Value: o.Value}
}

func emptyIfNil[T any](list []T) []T {
	if list == nil {
		return []T{}
	}
	return list
}

// ---- Areas ----

type areaRequest struct {
	ID       string   `json:"id"`
	Name     *string  `json:"name"`
	Color    *string  `json:"color"`
	Position *float64 `json:"position"`
}

func (h *handlers) areas(c *gin.Context) {
	areas, err := h.store.Areas(c.Request.Context(), scopeOf(c))
	respond(c, http.StatusOK, emptyIfNil(areas), err)
}

func (h *handlers) createArea(c *gin.Context) {
	var req areaRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID)) {
		return
	}
	area, err := h.store.CreateArea(c.Request.Context(), scopeOf(c), store.NewArea{ID: req.ID, Name: deref(req.Name), Color: deref(req.Color)})
	respond(c, http.StatusCreated, area, err)
}

func (h *handlers) updateArea(c *gin.Context) {
	var req areaRequest
	if !bind(c, &req) {
		return
	}
	area, err := h.store.UpdateArea(c.Request.Context(), scopeOf(c), c.Param("id"), store.AreaPatch{Name: req.Name, Color: req.Color, Position: req.Position})
	respond(c, http.StatusOK, area, err)
}

func (h *handlers) deleteArea(c *gin.Context) {
	deleted(c, h.store.DeleteArea(c.Request.Context(), scopeOf(c), c.Param("id")))
}

// ---- Tasks ----

type createTaskRequest struct {
	ID     string  `json:"id"`
	Title  string  `json:"title"`
	AreaID *string `json:"areaId"`
	Day    string  `json:"day"`
	Repeat string  `json:"repeat"`
	Until  *string `json:"until"`
}

type updateTaskRequest struct {
	Title    *string           `json:"title"`
	AreaID   optional[*string] `json:"areaId"`
	Day      *string           `json:"day"`
	Repeat   *string           `json:"repeat"`
	Until    optional[*string] `json:"until"`
	Position *float64          `json:"position"`
}

func (h *handlers) tasks(c *gin.Context) {
	tasks, err := h.store.Tasks(c.Request.Context(), scopeOf(c), c.Query("from"), c.Query("to"))
	respond(c, http.StatusOK, emptyIfNil(tasks), err)
}

func (h *handlers) createTask(c *gin.Context) {
	var req createTaskRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID), req.AreaID) {
		return
	}
	task, err := h.store.CreateTask(c.Request.Context(), scopeOf(c), store.NewTask{
		ID: req.ID, Title: req.Title, AreaID: req.AreaID, Day: req.Day, Repeat: req.Repeat, Until: req.Until,
	})
	respond(c, http.StatusCreated, task, err)
}

func (h *handlers) updateTask(c *gin.Context) {
	var req updateTaskRequest
	if !bind(c, &req) || !validOptionalID(c, req.AreaID.Value) {
		return
	}
	task, err := h.store.UpdateTask(c.Request.Context(), scopeOf(c), c.Param("id"), store.TaskPatch{
		Title: req.Title, AreaID: toOptional(req.AreaID), Day: req.Day, Repeat: req.Repeat, Until: toOptional(req.Until), Position: req.Position,
	})
	respond(c, http.StatusOK, task, err)
}

func (h *handlers) setTaskDone(done bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		task, err := h.store.SetTaskDone(c.Request.Context(), scopeOf(c), c.Param("id"), c.Param("day"), done)
		respond(c, http.StatusOK, task, err)
	}
}

func (h *handlers) deleteTask(c *gin.Context) {
	deleted(c, h.store.DeleteTask(c.Request.Context(), scopeOf(c), c.Param("id")))
}

// ---- Events ----

type createEventRequest struct {
	ID         string  `json:"id"`
	Title      string  `json:"title"`
	Day        string  `json:"day"`
	LastDay    *string `json:"lastDay"`
	Starts     *string `json:"starts"`
	Ends       *string `json:"ends"`
	AreaID     *string `json:"areaId"`
	Notes      string  `json:"notes"`
	Repeat     string  `json:"repeat"`
	Until      *string `json:"until"`
	Checkable  bool    `json:"checkable"`
	Color      *string `json:"color"`
	CalendarID *string `json:"calendarId"`
}

type updateEventRequest struct {
	Title      *string           `json:"title"`
	Day        *string           `json:"day"`
	LastDay    optional[*string] `json:"lastDay"`
	Starts     optional[*string] `json:"starts"`
	Ends       optional[*string] `json:"ends"`
	AreaID     optional[*string] `json:"areaId"`
	Notes      *string           `json:"notes"`
	Repeat     *string           `json:"repeat"`
	Until      optional[*string] `json:"until"`
	Checkable  *bool             `json:"checkable"`
	Color      optional[*string] `json:"color"`
	CalendarID optional[*string] `json:"calendarId"`
}

func (h *handlers) events(c *gin.Context) {
	events, err := h.store.Events(c.Request.Context(), scopeOf(c), c.Query("from"), c.Query("to"), pageFolders(c))
	respond(c, http.StatusOK, emptyIfNil(events), err)
}

// mayCalendar checks that an event may go on a calendar page (nil: the person's own events).
func (h *handlers) mayCalendar(c *gin.Context, calendar *string) bool {
	if calendar == nil {
		return true
	}
	p, err := h.store.PageOf(c.Request.Context(), scopeOf(c).VaultID, "calendar", *calendar)
	if err != nil {
		fail(c, err)
		return false
	}
	return h.mayPage(c, p, true)
}

func (h *handlers) createEvent(c *gin.Context) {
	var req createEventRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID), req.AreaID, req.CalendarID) || !h.mayCalendar(c, req.CalendarID) {
		return
	}
	event, err := h.store.CreateEvent(c.Request.Context(), scopeOf(c), store.NewEvent{
		ID: req.ID, Title: req.Title, Day: req.Day, LastDay: req.LastDay, Starts: req.Starts, Ends: req.Ends, AreaID: req.AreaID, Notes: req.Notes,
		Repeat: req.Repeat, Until: req.Until, Checkable: req.Checkable, Color: req.Color, CalendarID: req.CalendarID,
	})
	respond(c, http.StatusCreated, event, err)
}

func (h *handlers) updateEvent(c *gin.Context) {
	patch, ok := h.eventPatch(c)
	if !ok {
		return
	}
	// A new title or day takes the links that name the event with it, through the hub as a rename does
	var event store.Event
	err := h.renamingPage(c, patch.Title != nil || patch.Day != nil, func(ctx context.Context) (changed []store.Note, err error) {
		event, changed, err = h.store.UpdateEventLinks(ctx, scopeOf(c), c.Param("id"), patch)
		return changed, err
	})
	respond(c, http.StatusOK, event, err)
}

func (h *handlers) linkables(c *gin.Context) {
	l, err := h.store.Linkables(c.Request.Context(), scopeOf(c), pageFolders(c))
	respond(c, http.StatusOK, l, err)
}

// eventPatch reads a change to an event, and checks the calendar it may go on.
func (h *handlers) eventPatch(c *gin.Context) (store.EventPatch, bool) {
	var req updateEventRequest
	if !bind(c, &req) || !validOptionalID(c, req.AreaID.Value, req.CalendarID.Value) || (req.CalendarID.Set && !h.mayCalendar(c, req.CalendarID.Value)) {
		return store.EventPatch{}, false
	}
	if req.CalendarID.Set && req.CalendarID.Value == nil && !mineToTakeOut(c, "an event") {
		return store.EventPatch{}, false
	}
	patch := store.EventPatch{Title: req.Title, Day: req.Day, LastDay: toOptional(req.LastDay), AreaID: toOptional(req.AreaID), Notes: req.Notes,
		Repeat: req.Repeat, Until: toOptional(req.Until), Checkable: req.Checkable, Color: toOptional(req.Color), CalendarID: toOptional(req.CalendarID)}
	// Times change together: both set, or both null for an all-day event
	if req.Starts.Set || req.Ends.Set {
		switch {
		case req.Starts.Value != nil && req.Ends.Value != nil:
			patch.Times = store.Optional[[2]string]{Set: true, Value: &[2]string{*req.Starts.Value, *req.Ends.Value}}
		case req.Starts.Value == nil && req.Ends.Value == nil:
			patch.Times = store.Optional[[2]string]{Set: true}
		default:
			c.JSON(http.StatusBadRequest, gin.H{"error": "give both a start and an end time, or neither for an all-day event"})
			return patch, false
		}
	}
	return patch, true
}

// changeRoutine changes one day of a routine, that day and the following, or all of them; it answers with the event
// that has the change.
func (h *handlers) changeRoutine(c *gin.Context) {
	patch, ok := h.eventPatch(c)
	if !ok {
		return
	}
	event, err := h.store.ChangeRoutine(c.Request.Context(), scopeOf(c), c.Param("id"), c.Param("day"), store.RoutineScope(c.Query("scope")), patch)
	respond(c, http.StatusOK, event, err)
}

func (h *handlers) deleteRoutineDays(c *gin.Context) {
	deleted(c, h.store.DeleteRoutineDays(c.Request.Context(), scopeOf(c), c.Param("id"), c.Param("day"), store.RoutineScope(c.Query("scope"))))
}

func (h *handlers) setEventDone(done bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		event, err := h.store.SetEventDone(c.Request.Context(), scopeOf(c), c.Param("id"), c.Param("day"), done)
		respond(c, http.StatusOK, event, err)
	}
}

func (h *handlers) deleteEvent(c *gin.Context) {
	deleted(c, h.store.DeleteEvent(c.Request.Context(), scopeOf(c), c.Param("id")))
}

// ---- Boards ----

type createBoardRequest struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Key is the one wanted (WEB); left out, Ink makes one from the name
	Key    string  `json:"key"`
	AreaID *string `json:"areaId"`
	// Place "tree" puts it in the vault's tree, in FolderID (null: the root); otherwise it is the person's own
	Place    string  `json:"place"`
	FolderID *string `json:"folderId"`
}

type updateBoardRequest struct {
	Name     *string           `json:"name"`
	Key      *string           `json:"key"`
	AreaID   optional[*string] `json:"areaId"`
	Place    *string           `json:"place"`
	FolderID optional[*string] `json:"folderId"`
}

type columnRequest struct {
	ID       string   `json:"id"`
	Name     *string  `json:"name"`
	Position *float64 `json:"position"`
	Category *string  `json:"category"`
	// Today is the person's own day, for the stories a change of category makes done
	Today string `json:"today"`
}

type epicRequest struct {
	ID          string  `json:"id"`
	Title       *string `json:"title"`
	Color       *string `json:"color"`
	Description *string `json:"description"`
}

type createStoryRequest struct {
	Kind        string  `json:"kind"`
	ID          string  `json:"id"`
	ColumnID    string  `json:"columnId"`
	EpicID      *string `json:"epicId"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	DueOn       *string `json:"dueOn"`
}

type updateStoryRequest struct {
	Kind        *string           `json:"kind"`
	LabelIDs    *[]string         `json:"labelIds"`
	BlockedBy   *[]string         `json:"blockedBy"`
	Title       *string           `json:"title"`
	Description *string           `json:"description"`
	ColumnID    *string           `json:"columnId"`
	Today       *string           `json:"today"`
	EpicID      optional[*string] `json:"epicId"`
	DueOn       optional[*string] `json:"dueOn"`
	Position    *float64          `json:"position"`
	AssigneeID  optional[*string] `json:"assigneeId"`
}

func (h *handlers) boards(c *gin.Context) {
	boards, err := h.store.Boards(c.Request.Context(), scopeOf(c), pageFolders(c))
	respond(c, http.StatusOK, emptyIfNil(boards), err)
}

func (h *handlers) board(c *gin.Context) {
	d, err := h.store.Board(c.Request.Context(), scopeOf(c), c.Param("id"))
	d.Columns, d.Epics, d.Stories = emptyIfNil(d.Columns), emptyIfNil(d.Epics), emptyIfNil(d.Stories)
	respond(c, http.StatusOK, d, err)
}

func (h *handlers) createBoard(c *gin.Context) {
	var req createBoardRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID), req.AreaID, req.FolderID) {
		return
	}
	tree := req.Place == "tree"
	if tree && !mayEditFolder(c, req.FolderID) {
		return
	}
	board, err := h.store.CreateBoard(c.Request.Context(), scopeOf(c), store.NewBoard{ID: req.ID, Name: req.Name, Key: req.Key, AreaID: req.AreaID, Tree: tree, FolderID: req.FolderID})
	if err == nil && tree {
		h.treeChanged(c)
		h.record(c, store.NewActivity{Action: "board.create", FolderID: board.FolderID, Title: board.Name, Detail: h.folderName(c, board.FolderID)})
	}
	respond(c, http.StatusCreated, board, err)
}

func (h *handlers) updateBoard(c *gin.Context) {
	var req updateBoardRequest
	if !bind(c, &req) || !validOptionalID(c, req.AreaID.Value, req.FolderID.Value) {
		return
	}
	patch := store.BoardPatch{Name: req.Name, Key: req.Key, AreaID: toOptional(req.AreaID)}
	// Into the tree, or moved in it: the folder must be one the person may edit
	if req.FolderID.Set || (req.Place != nil && *req.Place == "tree") {
		if !mayEditFolder(c, req.FolderID.Value) {
			return
		}
		patch.Move, patch.FolderID = true, req.FolderID.Value
	}
	if req.Place != nil && *req.Place == "personal" {
		// Out of the tree, into someone's own planner: only into its owner's, by them
		if !mineToTakeOut(c, "a board") {
			return
		}
		patch.Personal = true
	}
	old := pageOf(c)
	var board store.Board
	// Renaming a page, or a new key, rewrites the links that name them
	err := h.renamingPage(c, (req.Name != nil && old.Tree) || req.Key != nil, func(ctx context.Context) (changed []store.Note, err error) {
		board, changed, err = h.store.UpdateBoard(ctx, scopeOf(c), c.Param("id"), patch)
		return changed, err
	})
	if err == nil && (old.Tree || board.Place == "tree") {
		h.treeChanged(c)
		// What the others see change: the vault's pages
		switch {
		case patch.Personal:
			h.record(c, store.NewActivity{Action: "board.remove", Title: board.Name})
		case !old.Tree:
			h.record(c, store.NewActivity{Action: "board.add", FolderID: board.FolderID, Title: board.Name, Detail: h.folderName(c, board.FolderID)})
		case patch.Move && !samePlace(board.FolderID, old.FolderID):
			h.record(c, store.NewActivity{Action: "board.move", FolderID: board.FolderID, Title: board.Name, Detail: h.folderName(c, board.FolderID)})
		}
		if board.Name != old.Name && !patch.Personal {
			h.record(c, store.NewActivity{Action: "board.rename", FolderID: board.FolderID, Title: board.Name, Detail: old.Name})
		}
	}
	respond(c, http.StatusOK, board, err)
}

func (h *handlers) deleteBoard(c *gin.Context) {
	err := h.store.DeleteBoard(c.Request.Context(), scopeOf(c), c.Param("id"))
	if p := pageOf(c); err == nil && p.Tree {
		h.treeChanged(c)
		h.record(c, store.NewActivity{Action: "board.delete", Title: p.Name})
	}
	deleted(c, err)
}

func (h *handlers) createColumn(c *gin.Context) {
	var req columnRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID)) {
		return
	}
	column, err := h.store.CreateColumn(c.Request.Context(), scopeOf(c), c.Param("id"), req.ID, deref(req.Name), deref(req.Category))
	respond(c, http.StatusCreated, column, err)
}

func (h *handlers) updateColumn(c *gin.Context) {
	var req columnRequest
	if !bind(c, &req) {
		return
	}
	column, err := h.store.UpdateColumn(c.Request.Context(), scopeOf(c), c.Param("id"), req.Name, req.Position, req.Category, req.Today)
	respond(c, http.StatusOK, column, err)
}

func (h *handlers) deleteColumn(c *gin.Context) {
	deleted(c, h.store.DeleteColumn(c.Request.Context(), scopeOf(c), c.Param("id")))
}

func (h *handlers) createEpic(c *gin.Context) {
	var req epicRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID)) {
		return
	}
	epic, err := h.store.CreateEpic(c.Request.Context(), scopeOf(c), c.Param("id"), store.NewEpic{
		ID: req.ID, Title: deref(req.Title), Color: deref(req.Color), Description: deref(req.Description),
	})
	respond(c, http.StatusCreated, epic, err)
}

func (h *handlers) updateEpic(c *gin.Context) {
	var req epicRequest
	if !bind(c, &req) {
		return
	}
	epic, err := h.store.UpdateEpic(c.Request.Context(), scopeOf(c), c.Param("id"), store.EpicPatch{
		Title: req.Title, Color: req.Color, Description: req.Description,
	})
	respond(c, http.StatusOK, epic, err)
}

func (h *handlers) deleteEpic(c *gin.Context) {
	deleted(c, h.store.DeleteEpic(c.Request.Context(), scopeOf(c), c.Param("id")))
}

func (h *handlers) createStory(c *gin.Context) {
	var req createStoryRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID), &req.ColumnID, req.EpicID) {
		return
	}
	story, err := h.store.CreateStory(c.Request.Context(), scopeOf(c), c.Param("id"), store.NewStory{
		ID: req.ID, ColumnID: req.ColumnID, EpicID: req.EpicID, Title: req.Title, Description: req.Description, DueOn: req.DueOn, Kind: req.Kind,
	})
	respond(c, http.StatusCreated, story, err)
}

func (h *handlers) updateStory(c *gin.Context) {
	var req updateStoryRequest
	if !bind(c, &req) || !validOptionalID(c, req.ColumnID, req.EpicID.Value, req.AssigneeID.Value) {
		return
	}
	for _, list := range []*[]string{req.LabelIDs, req.BlockedBy} {
		if list != nil {
			for i := range *list {
				if !validOptionalID(c, &(*list)[i]) {
					return
				}
			}
		}
	}
	story, err := h.store.UpdateStory(c.Request.Context(), scopeOf(c), c.Param("id"), store.StoryPatch{
		Title: req.Title, Description: req.Description, ColumnID: req.ColumnID, Today: req.Today,
		EpicID: toOptional(req.EpicID), DueOn: toOptional(req.DueOn), Position: req.Position,
		Kind: req.Kind, LabelIDs: req.LabelIDs, BlockedBy: req.BlockedBy, AssigneeID: toOptional(req.AssigneeID),
	})
	// Whoever is given a story hears of it, unless they gave it to themselves
	if who := req.AssigneeID.Value; err == nil && who != nil && *who != userOf(c).ID {
		h.notify(c.Request.Context(), store.NewNotification{
			UserID: *who, Kind: "assign", VaultID: scopeOf(c).VaultID, ActorID: userOf(c).ID,
			Title: story.Title, Detail: pageOf(c).Name, Target: "story:" + story.BoardID + ":" + story.ID,
		})
	}
	respond(c, http.StatusOK, story, err)
}

func (h *handlers) deleteStory(c *gin.Context) {
	deleted(c, h.store.DeleteStory(c.Request.Context(), scopeOf(c), c.Param("id")))
}

func (h *handlers) dueStories(c *gin.Context) {
	stories, err := h.store.DueStories(c.Request.Context(), scopeOf(c), c.Query("from"), c.Query("to"), pageFolders(c))
	respond(c, http.StatusOK, emptyIfNil(stories), err)
}

func nonEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// ---- Checklists and the day's log ----

type itemRequest struct {
	ID       string   `json:"id"`
	Text     *string  `json:"text"`
	Position *float64 `json:"position"`
}

func (h *handlers) addItem(parent string) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req itemRequest
		if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID)) {
			return
		}
		in := store.NewItem{ID: req.ID, Text: deref(req.Text)}
		id := c.Param("id")
		if parent == "task" {
			in.TaskID = &id
		} else {
			in.StoryID = &id
		}
		item, err := h.store.AddItem(c.Request.Context(), scopeOf(c), in)
		respond(c, http.StatusCreated, item, err)
	}
}

func (h *handlers) updateItem(c *gin.Context) {
	var req itemRequest
	if !bind(c, &req) {
		return
	}
	item, err := h.store.UpdateItem(c.Request.Context(), scopeOf(c), c.Param("id"), req.Text, req.Position)
	respond(c, http.StatusOK, item, err)
}

func (h *handlers) setItemDone(done bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		item, err := h.store.SetItemDone(c.Request.Context(), scopeOf(c), c.Param("id"), c.Param("day"), done)
		respond(c, http.StatusOK, item, err)
	}
}

func (h *handlers) deleteItem(c *gin.Context) {
	deleted(c, h.store.DeleteItem(c.Request.Context(), scopeOf(c), c.Param("id")))
}

func (h *handlers) dayLog(c *gin.Context) {
	l, err := h.store.Log(c.Request.Context(), scopeOf(c), c.Query("day"))
	respond(c, http.StatusOK, l, err)
}

// ---- Labels, stories in Today, and each person's own settings ----

type labelRequest struct {
	ID    string  `json:"id"`
	Name  *string `json:"name"`
	Color *string `json:"color"`
}

func (h *handlers) createLabel(c *gin.Context) {
	var req labelRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID)) {
		return
	}
	l, err := h.store.CreateLabel(c.Request.Context(), scopeOf(c), c.Param("id"), req.ID, deref(req.Name), deref(req.Color))
	respond(c, http.StatusCreated, l, err)
}

func (h *handlers) updateLabel(c *gin.Context) {
	var req labelRequest
	if !bind(c, &req) {
		return
	}
	l, err := h.store.UpdateLabel(c.Request.Context(), scopeOf(c), c.Param("id"), req.Name, req.Color)
	respond(c, http.StatusOK, l, err)
}

func (h *handlers) deleteLabel(c *gin.Context) {
	deleted(c, h.store.DeleteLabel(c.Request.Context(), scopeOf(c), c.Param("id")))
}

func (h *handlers) todayStories(c *gin.Context) {
	list, err := h.store.TodayStories(c.Request.Context(), scopeOf(c), c.Query("day"))
	respond(c, http.StatusOK, emptyIfNil(list), err)
}

func (h *handlers) mySettings(c *gin.Context) {
	s, err := h.store.UserSettings(c.Request.Context(), userOf(c).ID)
	respond(c, http.StatusOK, s, err)
}

func (h *handlers) setMySettings(c *gin.Context) {
	var req store.UserSettings
	if !bind(c, &req) {
		return
	}
	s, err := h.store.SetUserSettings(c.Request.Context(), userOf(c).ID, req)
	respond(c, http.StatusOK, s, err)
}
